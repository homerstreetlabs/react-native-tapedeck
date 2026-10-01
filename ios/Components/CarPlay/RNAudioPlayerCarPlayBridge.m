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
// - Request IDs are monotonically increasing 32-bit integers. Wraparound
//   is harmless because requests are short-lived (<5s typical) and we
//   only correlate by exact match.
// - On JS reply we always invoke the completion exactly once, then
//   evict from the map. If JS replies twice for the same id (shouldn't
//   happen) the second reply is silently dropped.
// - On request without an emitter we invoke the completion with [] on
//   the next runloop tick so the CarPlay scene delegate sees an empty
//   list instead of hanging.

#import "RNAudioPlayerCarPlayBridge.h"

static NSString *const kRNTPCarPlayBrowseChildrenRequestedEvent = @"browse-children-requested";
static NSString *const kRNTPCarPlayBrowseRefreshRequestedEvent = @"browse-refresh-requested";

@interface RNAudioPlayerCarPlayBridge ()
@property (nonatomic, strong) NSMutableDictionary<NSNumber *, void (^)(NSArray<NSDictionary *> *)> *pending;
@property (nonatomic, assign) NSInteger nextRequestId;
/// YES once `browse-refresh-requested` has been emitted for the current
/// interface-controller connection. Main queue only.
@property (nonatomic, assign) BOOL refreshEmittedForConnection;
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
    _nextRequestId = 1;
    _tabs = @[];
  }
  return self;
}

#pragma mark - State setters

- (void)setRootId:(nullable NSString *)rootId {
  _rootId = [rootId copy];
  // If a CarPlay scene is already connected, ask it to rebuild its root
  // template against the new root id.
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf.sceneHandle refreshRootTemplate];
  });
}

- (void)setTabs:(NSArray<NSDictionary<NSString *, id> *> *)tabs {
  _tabs = tabs ? [tabs copy] : @[];
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf.sceneHandle refreshRootTemplate];
  });
}

- (void)clearBrowseState {
  _rootId = nil;
  _tabs = @[];
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    [weakSelf.sceneHandle clearRootTemplate];
  });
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
    if (emitter == nil) {
      // No JS bridge attached. Resolve empty and bail — the dashboard
      // will just show a graceful empty state.
      completion(@[]);
      return;
    }
    NSInteger requestId = strongSelf.nextRequestId++;
    if (strongSelf.nextRequestId == NSIntegerMax) {
      strongSelf.nextRequestId = 1;
    }
    strongSelf.pending[@(requestId)] = [completion copy];
    [emitter sendCarPlayEvent:kRNTPCarPlayBrowseChildrenRequestedEvent
                        body:@{ @"parentId": parentId, @"requestId": @(requestId) }];
  });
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
    [emitter sendCarPlayEvent:kRNTPCarPlayBrowseRefreshRequestedEvent
                         body:@{ @"platform": @"ios" }];
  });
}

- (void)notifyCarPlayDisconnected {
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    weakSelf.refreshEmittedForConnection = NO;
  });
}

- (void)provideChildren:(NSArray<NSDictionary<NSString *, id> *> *)children
              requestId:(NSInteger)requestId {
  __weak typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) return;
    void (^completion)(NSArray<NSDictionary *> *) = strongSelf.pending[@(requestId)];
    if (completion == nil) return; // already-resolved or unknown — drop.
    [strongSelf.pending removeObjectForKey:@(requestId)];
    completion(children ?: @[]);
  });
}

@end
