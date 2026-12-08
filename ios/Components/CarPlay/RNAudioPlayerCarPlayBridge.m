// RNAudioPlayerCarPlayBridge.m
//
// Modified 2026-05-11 for react-native-audio-player: D2b adds the
// `notifyPlaybackStarted` hook which the TurboModule's `play:` method
// calls so the scene delegate can push `CPNowPlayingTemplate` onto the
// CarPlay navigation stack.
//
// See header for design notes. Key invariants:
// - Singleton, lazily allocated via dispatch_once.
// - All in-flight bookkeeping happens on the main queue (CarPlay UI is
//   already main-thread-bound, and RN's NativeEventEmitter dispatches
//   listeners on the JS thread regardless of where we emit from, so we
//   pick main for simplicity).
// - Request IDs are monotonically increasing integers. Wraparound is
//   harmless because requests are short-lived and we only correlate by
//   exact match.
// - Every request is answered exactly once: by JS, or by the timeout
//   after `RNAudioPlayerCarPlayBrowseTimeout` seconds with the persisted
//   snapshot for that parent id (or []). A JS reply for an id that is no
//   longer pending is dropped, except that a reply arriving after the
//   timeout refreshes the snapshot and is shown through
//   `showLateChildren:forParentId:`.
// - Without an emitter (JS not running) the completion is invoked with
//   the snapshot (or []) on the next runloop tick, so the CarPlay scene
//   delegate never hangs.
// - rootId and tabs are persisted in NSUserDefaults and restored when the
//   singleton is created, so a CarPlay-only cold launch shows the last
//   configuration before JS runs. Children snapshots are a bounded JSON
//   file in the Caches directory.

#import "RNAudioPlayerCarPlayBridge.h"

static NSString *const kRNTPCarPlayBrowseChildrenRequestedEvent = @"browse-children-requested";
static NSString *const kRNAPCarPlayBrowseRefreshRequestedEvent = @"browse-refresh-requested";

static NSString *const kRNAPCarPlaySearchPrefix = @"search:";

NSTimeInterval const RNAudioPlayerCarPlayBrowseTimeout = 10.0;

// NSUserDefaults keys. Namespaced so they cannot collide with host-app keys.
static NSString *const kRNAPCarPlayDefaultsRootIdKey = @"com.anojht.audioplayer.carplay.rootId";
static NSString *const kRNAPCarPlayDefaultsPublishCountKey = @"com.anojht.audioplayer.carplay.publishCount";
static NSString *const kRNAPCarPlayDefaultsTabsKey = @"com.anojht.audioplayer.carplay.tabs";

static NSString *const kRNAPCarPlaySnapshotFileName = @"rnap_carplay_browse_snapshot.json";
static NSInteger const kRNAPCarPlaySnapshotVersion = 1;
static NSUInteger const kRNAPCarPlaySnapshotMaxParents = 64;
static NSUInteger const kRNAPCarPlaySnapshotMaxItemsPerParent = 200;
static NSUInteger const kRNAPCarPlaySnapshotMaxBytes = 512 * 1024;
static NSUInteger const kRNAPCarPlayMaxTimedOutRequests = 32;

@interface RNAudioPlayerCarPlayBridge ()
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, void (^)(NSArray<NSDictionary *> *)> *pending;
/// requestId -> parentId for every pending request (main queue only).
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, NSString *> *pendingParentIds;
/// requestId -> parentId for requests the timeout answered (main queue
/// only). Lets a late JS reply refresh the snapshot. Bounded.
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, NSString *> *timedOutParentIds;
@property (nonatomic, assign) NSInteger nextRequestId;
/// YES once `browse-refresh-requested` has been emitted for the current
/// interface-controller connection. Main queue only.
@property (nonatomic, assign) BOOL refreshEmittedForConnection;
/// YES once JS called `setRootId:` in this launch, i.e. a resolver is
/// subscribed. A rootId restored from NSUserDefaults leaves this NO.
@property (atomic, assign) BOOL rootRegisteredThisLaunch;
/// parentId -> children (wire dictionaries). Guarded by @synchronized(self).
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSArray *> *snapshot;
/// Snapshot keys, oldest first. Guarded by @synchronized(self).
@property (nonatomic, strong) NSMutableArray<NSString *> *snapshotOrder;
@property (nonatomic, assign) BOOL snapshotLoaded;
@property (nonatomic, strong) dispatch_queue_t ioQueue;
@end

@implementation RNAudioPlayerCarPlayBridge

// `rootId` and `tabs` are declared `readonly` in the public header. We
// synthesize the backing ivars here and provide custom mutation methods
// (`setRootId:`, `setTabs:`, `clearBrowseState`) that fire scene-handle
// callbacks alongside the assignment. We use `@synthesize` to avoid
// having the synthesizer auto-generate a `setRootId:` setter that would
// collide with our explicitly-implemented method of the same selector.
@synthesize rootId = _rootId;
@synthesize tabs = _tabs;

+ (instancetype)sharedInstance {
  static RNAudioPlayerCarPlayBridge *instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[RNAudioPlayerCarPlayBridge alloc] init];
  });
  return instance;
}

- (instancetype)init {
  self = [super init];
  if (self) {
    _pending = [NSMutableDictionary dictionary];
    _pendingParentIds = [NSMutableDictionary dictionary];
    _timedOutParentIds = [NSMutableDictionary dictionary];
    _nextRequestId = 1;
    _tabs = @[];
    _snapshot = [NSMutableDictionary dictionary];
    _snapshotOrder = [NSMutableArray array];
    _ioQueue = dispatch_queue_create("com.anojht.audioplayer.carplay.browse-store", DISPATCH_QUEUE_SERIAL);
    [self restorePersistedConfiguration];
  }
  return self;
}

#pragma mark - Persistence (root id / tabs)

- (void)restorePersistedConfiguration {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  id storedRoot = [defaults objectForKey:kRNAPCarPlayDefaultsRootIdKey];
  if ([storedRoot isKindOfClass:[NSString class]] && [(NSString *)storedRoot length] > 0) {
    _rootId = [(NSString *)storedRoot copy];
  }
  id storedTabs = [defaults objectForKey:kRNAPCarPlayDefaultsTabsKey];
  if ([storedTabs isKindOfClass:[NSData class]]) {
    id decoded = [NSJSONSerialization JSONObjectWithData:(NSData *)storedTabs options:0 error:nil];
    if ([decoded isKindOfClass:[NSArray class]]) {
      _tabs = [RNAudioPlayerCarPlayBridge sanitizedTabs:(NSArray *)decoded];
    }
  }
}

/// Keep only the keys the scene delegate reads, with property-list /
/// JSON-safe values. Drops NSNull and malformed entries.
+ (NSArray<NSDictionary<NSString *, id> *> *)sanitizedTabs:(NSArray *)tabs {
  NSMutableArray<NSDictionary<NSString *, id> *> *out = [NSMutableArray arrayWithCapacity:tabs.count];
  for (id raw in tabs) {
    if (![raw isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary *tab = (NSDictionary *)raw;
    id tabId = tab[@"id"];
    if (![tabId isKindOfClass:[NSString class]]) continue;
    NSMutableDictionary<NSString *, id> *clean = [NSMutableDictionary dictionary];
    clean[@"id"] = tabId;
    id title = tab[@"title"];
    clean[@"title"] = [title isKindOfClass:[NSString class]] ? title : @"";
    id iconAsset = tab[@"iconAsset"];
    if ([iconAsset isKindOfClass:[NSString class]]) clean[@"iconAsset"] = iconAsset;
    id search = tab[@"searchTemplate"];
    if ([search isKindOfClass:[NSNumber class]]) clean[@"searchTemplate"] = @([(NSNumber *)search boolValue]);
    [out addObject:[clean copy]];
  }
  return [out copy];
}

/// Also counts how many times this root id was published in a row,
/// across launches. A different root id starts the count again at 1.
- (void)persistRootId:(nullable NSString *)rootId {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  if (rootId.length > 0) {
    BOOL samePersisted = [rootId isEqualToString:[defaults stringForKey:kRNAPCarPlayDefaultsRootIdKey]];
    NSInteger count = samePersisted ? [defaults integerForKey:kRNAPCarPlayDefaultsPublishCountKey] + 1 : 1;
    [defaults setObject:rootId forKey:kRNAPCarPlayDefaultsRootIdKey];
    [defaults setInteger:count forKey:kRNAPCarPlayDefaultsPublishCountKey];
  } else {
    [defaults removeObjectForKey:kRNAPCarPlayDefaultsRootIdKey];
    [defaults removeObjectForKey:kRNAPCarPlayDefaultsPublishCountKey];
  }
}

- (void)persistTabs:(NSArray<NSDictionary<NSString *, id> *> *)tabs {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  if (tabs.count == 0 || ![NSJSONSerialization isValidJSONObject:tabs]) {
    [defaults removeObjectForKey:kRNAPCarPlayDefaultsTabsKey];
    return;
  }
  NSData *data = [NSJSONSerialization dataWithJSONObject:tabs options:0 error:nil];
  if (data != nil) {
    [defaults setObject:data forKey:kRNAPCarPlayDefaultsTabsKey];
  } else {
    [defaults removeObjectForKey:kRNAPCarPlayDefaultsTabsKey];
  }
}

#pragma mark - Persistence (children snapshot)

- (nullable NSURL *)snapshotFileURL {
  NSURL *caches = [[[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory
                                                          inDomains:NSUserDomainMask] firstObject];
  return [caches URLByAppendingPathComponent:kRNAPCarPlaySnapshotFileName];
}

/// Must be called inside @synchronized(self).
- (void)loadSnapshotIfNeededLocked {
  if (self.snapshotLoaded) return;
  self.snapshotLoaded = YES;
  NSURL *url = [self snapshotFileURL];
  if (url == nil) return;
  NSData *data = [NSData dataWithContentsOfURL:url];
  if (data == nil || data.length > kRNAPCarPlaySnapshotMaxBytes) return;
  id root = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if (![root isKindOfClass:[NSDictionary class]]) return;
  if (![root[@"version"] isEqual:@(kRNAPCarPlaySnapshotVersion)]) return;
  id entries = root[@"entries"];
  if (![entries isKindOfClass:[NSArray class]]) return;
  for (id entry in (NSArray *)entries) {
    if (![entry isKindOfClass:[NSDictionary class]]) continue;
    id parentId = entry[@"parentId"];
    id children = entry[@"children"];
    if (![parentId isKindOfClass:[NSString class]] || ![children isKindOfClass:[NSArray class]]) continue;
    if (self.snapshot[parentId] == nil) [self.snapshotOrder addObject:parentId];
    self.snapshot[parentId] = children;
  }
}

- (nullable NSArray<NSDictionary<NSString *, id> *> *)snapshotForParentId:(NSString *)parentId {
  @synchronized (self) {
    [self loadSnapshotIfNeededLocked];
    return self.snapshot[parentId];
  }
}

/// Must be called inside @synchronized(self).
- (nullable NSData *)serializedSnapshotLocked {
  NSMutableArray *entries = [NSMutableArray arrayWithCapacity:self.snapshotOrder.count];
  for (NSString *parentId in self.snapshotOrder) {
    NSArray *children = self.snapshot[parentId];
    if (children == nil) continue;
    [entries addObject:@{ @"parentId": parentId, @"children": children }];
  }
  NSDictionary *root = @{ @"version": @(kRNAPCarPlaySnapshotVersion), @"entries": entries };
  if (![NSJSONSerialization isValidJSONObject:root]) return nil;
  return [NSJSONSerialization dataWithJSONObject:root options:0 error:nil];
}

- (void)storeSnapshot:(NSArray *)children forParentId:(NSString *)parentId {
  if ([parentId hasPrefix:kRNAPCarPlaySearchPrefix]) return;
  NSArray *bounded = children.count > kRNAPCarPlaySnapshotMaxItemsPerParent
      ? [children subarrayWithRange:NSMakeRange(0, kRNAPCarPlaySnapshotMaxItemsPerParent)]
      : [children copy];
  // Only JSON-serialisable answers are kept; anything else would make the
  // whole file unwritable.
  if (![NSJSONSerialization isValidJSONObject:bounded]) return;
  NSData *data = nil;
  @synchronized (self) {
    [self loadSnapshotIfNeededLocked];
    [self.snapshotOrder removeObject:parentId];
    [self.snapshotOrder addObject:parentId];
    self.snapshot[parentId] = bounded;
    while (self.snapshotOrder.count > kRNAPCarPlaySnapshotMaxParents) {
      NSString *eldest = self.snapshotOrder.firstObject;
      [self.snapshotOrder removeObjectAtIndex:0];
      [self.snapshot removeObjectForKey:eldest];
    }
    data = [self serializedSnapshotLocked];
    while (data != nil && data.length > kRNAPCarPlaySnapshotMaxBytes && self.snapshotOrder.count > 1) {
      NSString *eldest = self.snapshotOrder.firstObject;
      [self.snapshotOrder removeObjectAtIndex:0];
      [self.snapshot removeObjectForKey:eldest];
      data = [self serializedSnapshotLocked];
    }
    if (data != nil && data.length > kRNAPCarPlaySnapshotMaxBytes) {
      [self.snapshot removeAllObjects];
      [self.snapshotOrder removeAllObjects];
      data = [self serializedSnapshotLocked];
    }
  }
  NSURL *url = [self snapshotFileURL];
  if (data == nil || url == nil) return;
  dispatch_async(self.ioQueue, ^{
    [data writeToURL:url atomically:YES];
  });
}

- (void)clearSnapshot {
  @synchronized (self) {
    [self.snapshot removeAllObjects];
    [self.snapshotOrder removeAllObjects];
    // Nothing to load any more; never repopulate from a stale file.
    self.snapshotLoaded = YES;
  }
  NSURL *url = [self snapshotFileURL];
  if (url == nil) return;
  dispatch_async(self.ioQueue, ^{
    [[NSFileManager defaultManager] removeItemAtURL:url error:nil];
  });
}

#pragma mark - State setters

- (void)setRootId:(nullable NSString *)rootId {
  NSString *previous = _rootId;
  _rootId = [rootId copy];
  self.rootRegisteredThisLaunch = (rootId != nil);
  [self persistRootId:rootId];
  if (rootId == nil || ![rootId isEqualToString:previous]) {
    // Parent ids of the snapshot belong to the previous tree.
    [self clearSnapshot];
  }
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) return;
    [strongSelf reemitPendingRequests];
    // Same root id: the scene delegate refreshes in place.
    [strongSelf.sceneHandle refreshRootTemplate];
  });
}

- (void)setTabs:(NSArray<NSDictionary<NSString *, id> *> *)tabs {
  _tabs = [RNAudioPlayerCarPlayBridge sanitizedTabs:tabs ?: @[]];
  [self persistTabs:_tabs];
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf.sceneHandle refreshRootTemplate];
  });
}

- (void)clearBrowseState {
  _rootId = nil;
  _tabs = @[];
  self.rootRegisteredThisLaunch = NO;
  [self persistRootId:nil];
  [self persistTabs:@[]];
  [self clearSnapshot];
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf.sceneHandle clearRootTemplate];
  });
}

- (NSDictionary<NSString *, id> *)browseTreeInfo {
  NSString *rootId = self.rootId;
  if (rootId.length == 0) {
    return @{ @"hasPersistedTree": @NO };
  }
  NSInteger count = [[NSUserDefaults standardUserDefaults] integerForKey:kRNAPCarPlayDefaultsPublishCountKey];
  if (count <= 0) {
    return @{ @"hasPersistedTree": @YES, @"rootId": rootId };
  }
  return @{ @"hasPersistedTree": @YES, @"rootId": rootId, @"publishCount": @(count) };
}

#pragma mark - In-flight request map

- (void)requestChildrenForParentId:(NSString *)parentId
                        completion:(void (^)(NSArray<NSDictionary<NSString *, id> *> *children))completion {
  NSParameterAssert(parentId != nil);
  NSParameterAssert(completion != nil);
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) {
      completion(@[]);
      return;
    }
    id<RNAudioPlayerCarPlayEventEmitter> emitter = strongSelf.eventEmitter;
    NSArray *snapshot = [strongSelf snapshotForParentId:parentId];
    if (emitter == nil || (!strongSelf.rootRegisteredThisLaunch && snapshot != nil)) {
      // No JS bridge attached, or JS has not registered its resolver in
      // this launch yet (the root id was restored from NSUserDefaults):
      // answer from the snapshot (or empty) instead of waiting. When JS
      // registers, the scene delegate re-requests what it shows.
      completion(snapshot ?: @[]);
      return;
    }
    NSInteger requestId = strongSelf.nextRequestId++;
    if (strongSelf.nextRequestId == NSIntegerMax) {
      strongSelf.nextRequestId = 1;
    }
    NSNumber *key = @(requestId);
    strongSelf.pending[key] = [completion copy];
    strongSelf.pendingParentIds[key] = parentId;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(RNAudioPlayerCarPlayBrowseTimeout * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{
      [weakSelf timeOutRequestId:key];
    });
    [emitter sendCarPlayEvent:kRNTPCarPlayBrowseChildrenRequestedEvent
                         body:[RNAudioPlayerCarPlayBridge eventBodyForParentId:parentId requestId:requestId]];
  });
}

+ (NSDictionary *)eventBodyForParentId:(NSString *)parentId requestId:(NSInteger)requestId {
  return @{ @"parentId": parentId, @"requestId": @(requestId) };
}

/// Main queue. Answers a request JS did not answer in time.
- (void)timeOutRequestId:(NSNumber *)key {
  void (^completion)(NSArray<NSDictionary *> *) = self.pending[key];
  if (completion == nil) return; // JS answered in time.
  NSString *parentId = self.pendingParentIds[key];
  [self.pending removeObjectForKey:key];
  [self.pendingParentIds removeObjectForKey:key];
  if (parentId != nil) {
    if (self.timedOutParentIds.count >= kRNAPCarPlayMaxTimedOutRequests) {
      [self.timedOutParentIds removeAllObjects];
    }
    self.timedOutParentIds[key] = parentId;
  }
  NSArray *snapshot = parentId != nil ? [self snapshotForParentId:parentId] : nil;
  completion(snapshot ?: @[]);
}

/// Main queue. JS just registered a resolver: requests emitted before the
/// resolver subscribed would never be answered, so emit them again. Their
/// timeouts keep running.
- (void)reemitPendingRequests {
  id<RNAudioPlayerCarPlayEventEmitter> emitter = self.eventEmitter;
  if (emitter == nil) return;
  [self.timedOutParentIds removeAllObjects];
  NSDictionary<NSNumber *, NSString *> *pendingParents = [self.pendingParentIds copy];
  [pendingParents enumerateKeysAndObjectsUsingBlock:^(NSNumber *key, NSString *parentId, BOOL *stop) {
    (void)stop;
    [emitter sendCarPlayEvent:kRNTPCarPlayBrowseChildrenRequestedEvent
                         body:[RNAudioPlayerCarPlayBridge eventBodyForParentId:parentId requestId:key.integerValue]];
  }];
}

#pragma mark - D2b — Now Playing template notification

- (void)notifyPlaybackStarted {
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) return;
    id<RNAudioPlayerCarPlaySceneHandle> handle = strongSelf.sceneHandle;
    if ([handle respondsToSelector:@selector(pushNowPlayingTemplate)]) {
      [handle pushNowPlayingTemplate];
    }
  });
}

#pragma mark - Browse refresh notification

- (void)notifyCarPlayConnected {
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf || strongSelf.refreshEmittedForConnection) return;
    id<RNAudioPlayerCarPlayEventEmitter> emitter = strongSelf.eventEmitter;
    if (emitter == nil) return;
    strongSelf.refreshEmittedForConnection = YES;
    [emitter sendCarPlayEvent:kRNAPCarPlayBrowseRefreshRequestedEvent
                         body:@{ @"platform": @"ios" }];
  });
}

- (void)notifyCarPlayDisconnected {
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    weakSelf.refreshEmittedForConnection = NO;
  });
}

+ (nullable NSDictionary<NSString *, id> *)messageInAnswer:(NSArray *)answer {
  if (answer.count != 1) return nil;
  NSDictionary *only = answer.firstObject;
  if (![only isKindOfClass:[NSDictionary class]]) return nil;
  NSDictionary *message = only[@"message"];
  if (![message isKindOfClass:[NSDictionary class]]) return nil;
  if (![message[@"title"] isKindOfClass:[NSString class]]) return nil;
  return message;
}

/// An answer worth serving on the next launch: rows, or the statement
/// that the list is empty. "Could not load" says nothing about the list,
/// so the rows of the last good answer stay.
+ (BOOL)shouldKeepAnswer:(NSArray *)answer {
  NSDictionary *message = [self messageInAnswer:answer];
  return message == nil || [message[@"kind"] isEqual:@"empty"];
}

- (void)provideChildren:(NSArray<NSDictionary<NSString *, id> *> *)children
              requestId:(NSInteger)requestId {
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) return;
    NSArray *answer = [children isKindOfClass:[NSArray class]] ? children : @[];
    NSNumber *key = @(requestId);
    void (^completion)(NSArray<NSDictionary *> *) = strongSelf.pending[key];
    if (completion == nil) {
      // Already answered (twice, or by the timeout) or unknown. A late
      // answer for a timed-out request is still the freshest data for
      // that parent id: keep it and show it.
      NSString *lateParentId = strongSelf.timedOutParentIds[key];
      if (lateParentId == nil) return;
      [strongSelf.timedOutParentIds removeObjectForKey:key];
      if ([RNAudioPlayerCarPlayBridge shouldKeepAnswer:answer]) {
        [strongSelf storeSnapshot:answer forParentId:lateParentId];
      }
      id<RNAudioPlayerCarPlaySceneHandle> handle = strongSelf.sceneHandle;
      if ([handle respondsToSelector:@selector(showLateChildren:forParentId:)]) {
        [handle showLateChildren:answer forParentId:lateParentId];
      }
      return;
    }
    NSString *parentId = strongSelf.pendingParentIds[key];
    [strongSelf.pending removeObjectForKey:key];
    [strongSelf.pendingParentIds removeObjectForKey:key];
    if (parentId != nil && [RNAudioPlayerCarPlayBridge shouldKeepAnswer:answer]) {
      [strongSelf storeSnapshot:answer forParentId:parentId];
    }
    completion(answer);
  });
}

@end
