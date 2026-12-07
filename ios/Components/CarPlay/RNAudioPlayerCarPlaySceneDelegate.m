// RNAudioPlayerCarPlaySceneDelegate.m
//
// Modified 2026-05-11 for react-native-audio-player: D2b adds the
// `pushNowPlayingTemplate` method (push `CPNowPlayingTemplate.sharedTemplate`
// onto the interface controller, idempotently — no-op if already topmost)
// and the `CPSearchTemplate` integration (a search nav-bar button on each
// tab whose descriptor sets `searchTemplate = YES`, plus a
// `CPSearchTemplateDelegate` that funnels typed queries through the
// existing `BrowseChildrenRequested` plumbing with the shared
// `parentId = "search:<query>"` convention).
//
// See header for design notes. Implementation outline:
//
// `templateApplicationScene:didConnectInterfaceController:`
//   - Stores the interface controller.
//   - Registers self with the shared bridge so the bridge can ask the
//     scene to rebuild templates when JS calls setBrowseTree / setCarPlayTabs.
//   - Builds and pushes the root template (single list or tab bar).
//
// `templateApplicationScene:didDisconnectInterfaceController:`
//   - Clears the interface-controller reference.
//   - Unregisters from the bridge.
//
// Mapping `BrowseNode` (wire dict) -> CPListItem
//   - `playable=true`  -> tap handler invokes the JS `RemotePlayId` event
//     via the existing `MPRemoteCommandCenter`-style flow. We post a
//     `NSNotification` that `TrackPlayer.mm` observes and re-emits as
//     `RemotePlayId` so the consumer app's existing handler kicks in
//     (parity with Android Auto's Item-tap -> RemotePlayId path).
//   - `browsable=true` -> tap handler asks the bridge for that id's
//     children, builds a nested `CPListTemplate`, and pushes it.
//   - `iconUrl` -> resolved asynchronously via `NSURLSession`. The list
//     item's image is set on the main queue once the data is in. Failures
//     are silent (the item just renders without an icon).
//
// In-place updates (`refreshRootTemplate`)
//   - JS republishing the browse tree (`setBrowseTree` / `setCarPlayTabs`)
//     with the same root id and the same root kind (single list vs tab
//     bar) does NOT rebuild the root template: that would pop every
//     pushed screen and jump back to the first tab. Instead the visible
//     templates (root list or every tab, plus pushed lists still on the
//     stack) re-request their children and `updateSections:` in place.
//   - A changed tab set is applied with `-[CPTabBarTemplate updateTemplates:]`,
//     reusing the list template of every tab id that is still present.
//   - A pushed list is popped (back to the list it was opened from) only
//     when its node is gone from that list's new children or its title
//     changed (`CPListTemplate.title` is read-only).
//   - Limitations: pushed lists opened from search results are refreshed
//     but never validated; a node pushed twice under different parents is
//     tracked per push. A different root id, or switching between single
//     list and tab bar, still rebuilds the root template. An empty answer
//     leaves a list as it is, because a timed-out request without a
//     snapshot also answers empty; to empty a list, publish a new root.

#import "RNAudioPlayerCarPlaySceneDelegate.h"
#import "RNAudioPlayerCarPlayTimers.h"

#import <CarPlay/CarPlay.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <objc/runtime.h>

NSString * const RNAudioPlayerCarPlayPlayItemNotification = @"RNAudioPlayerCarPlayPlayItem";

// Associated-object key used to tag each CPListItem with the URL string
// it's currently loading, so a late-arriving network completion can
// detect when the row has been reused for a different node and skip
// painting the wrong image. The address of the static variable IS the
// key — see objc_setAssociatedObject docs.
static const void * RNTPIconUrlKey = &RNTPIconUrlKey;

/// A browse list pushed on the CarPlay stack. `listTemplate` is weak: once
/// CarPlay drops the template the record is pruned.
API_AVAILABLE(ios(13.0))
@interface RNAPCarPlayPushedNode : NSObject
/// The node whose children the pushed list shows.
@property (nonatomic, copy) NSString *nodeId;
/// Title of the node when it was pushed.
@property (nonatomic, copy) NSString *title;
/// Parent id of the list the node was tapped in; nil for search results.
@property (nonatomic, copy, nullable) NSString *containerParentId;
@property (nonatomic, weak, nullable) CPListTemplate *listTemplate;
@end

@implementation RNAPCarPlayPushedNode
@end

API_AVAILABLE(ios(13.0))
@interface RNAudioPlayerCarPlaySceneDelegate () <CPSearchTemplateDelegate>
@property (nonatomic, strong, nullable) CPInterfaceController *interfaceController;
@property (nonatomic, strong) NSURLSession *imageSession;
/// In-memory decoded-image cache. Keyed by URL string. Avoids re-decoding
/// downsampled thumbnails on every scroll / nav-push.
@property (nonatomic, strong) NSCache<NSString *, UIImage *> *iconCache;
/// Root id the installed root template was built for, and whether a root
/// template is installed at all. Used to decide between rebuilding and
/// updating in place.
@property (nonatomic, copy, nullable) NSString *installedRootId;
@property (nonatomic, assign) BOOL hasInstalledRoot;
/// Single-list root (nil when the root is a tab bar).
@property (nonatomic, strong, nullable) CPListTemplate *rootListTemplate;
/// Tab-bar root (nil when the root is a single list).
@property (nonatomic, strong, nullable) CPTabBarTemplate *tabBarTemplate;
/// Sanitized tab descriptors the tab bar was built from.
@property (nonatomic, copy) NSArray<NSDictionary *> *installedTabs;
/// tab id -> its list template. Values are owned by the tab bar.
@property (nonatomic, strong) NSMapTable<NSString *, CPListTemplate *> *tabTemplatesById;
/// Browse lists pushed on the interface-controller stack, oldest first.
@property (nonatomic, strong) NSMutableArray<RNAPCarPlayPushedNode *> *pushedNodes;
@end

/// Decode `data` into a UIImage sized for CarPlay list thumbnails.
/// Uses CGImageSource thumbnail generation so we don't pay full-res
/// decode for podcast covers that ship at 1400-3000px. Falls back to
/// plain UIImage decode if thumbnail generation fails.
static UIImage * RNTPDownsampledImage(NSData *data, CGFloat maxPixelSize) {
  CGImageSourceRef src = CGImageSourceCreateWithData((__bridge CFDataRef)data, NULL);
  if (!src) {
    return [UIImage imageWithData:data];
  }
  NSDictionary *opts = @{
    (id)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
    (id)kCGImageSourceShouldCacheImmediately: @YES,
    (id)kCGImageSourceCreateThumbnailWithTransform: @YES,
    (id)kCGImageSourceThumbnailMaxPixelSize: @(maxPixelSize),
  };
  CGImageRef thumb = CGImageSourceCreateThumbnailAtIndex(src, 0, (__bridge CFDictionaryRef)opts);
  CFRelease(src);
  if (!thumb) {
    return [UIImage imageWithData:data];
  }
  UIImage *image = [UIImage imageWithCGImage:thumb];
  CGImageRelease(thumb);
  return image;
}

@implementation RNAudioPlayerCarPlaySceneDelegate

- (instancetype)init {
  self = [super init];
  if (self) {
    // Default (caching) session, not ephemeral — we want HTTP cache
    // across navigations and launches. Plus a backing NSURLCache with
    // sensible limits so a long browse session doesn't blow up memory.
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration defaultSessionConfiguration];
    config.timeoutIntervalForRequest = 15.0;
    config.requestCachePolicy = NSURLRequestUseProtocolCachePolicy;
    config.URLCache = [[NSURLCache alloc] initWithMemoryCapacity:(8 * 1024 * 1024)
                                                    diskCapacity:(100 * 1024 * 1024)
                                                        diskPath:@"rntp_carplay_icons"];
    _imageSession = [NSURLSession sessionWithConfiguration:config];
    _iconCache = [NSCache new];
    _iconCache.countLimit = 200;
    _installedTabs = @[];
    _tabTemplatesById = [NSMapTable strongToWeakObjectsMapTable];
    _pushedNodes = [NSMutableArray array];
  }
  return self;
}

#pragma mark - CPTemplateApplicationSceneDelegate

- (void)templateApplicationScene:(CPTemplateApplicationScene *)templateApplicationScene
   didConnectInterfaceController:(CPInterfaceController *)interfaceController {
  self.interfaceController = interfaceController;
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  bridge.sceneHandle = self;
  [self installRootTemplate];
  // Let JS know the car started browsing so it can refresh its content.
  [bridge notifyCarPlayConnected];
  [self startJavaScriptIfNeeded];
  [RNAudioPlayerCarPlayTimers start];
}

/// When CarPlay launches the app, UIKit connects this scene only. An app that
/// starts React Native from its window scene delegate then has no JavaScript
/// to answer browse requests or play a tapped item. Such an app implements
/// `audioPlayerStartJavaScriptForCarPlay` on its app delegate, and it is asked
/// here to start React Native. Apps without the method are left alone.
- (void)startJavaScriptIfNeeded {
  if ([RNAudioPlayerCarPlayBridge sharedInstance].eventEmitter != nil) return;
  id<UIApplicationDelegate> appDelegate = UIApplication.sharedApplication.delegate;
  if ([appDelegate respondsToSelector:@selector(audioPlayerStartJavaScriptForCarPlay)]) {
    [(id<RNAudioPlayerCarPlayJavaScriptStarting>)appDelegate audioPlayerStartJavaScriptForCarPlay];
  }
}

- (void)templateApplicationScene:(CPTemplateApplicationScene *)templateApplicationScene
didDisconnectInterfaceController:(CPInterfaceController *)interfaceController {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  if (bridge.sceneHandle == self) {
    bridge.sceneHandle = nil;
    [bridge notifyCarPlayDisconnected];
  }
  [self resetInstalledRootState];
  self.interfaceController = nil;
}

#pragma mark - RNAudioPlayerCarPlaySceneHandle

- (void)refreshRootTemplate {
  if (self.interfaceController == nil) return;
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  NSString *rootId = bridge.rootId;
  NSArray<NSDictionary *> *tabs = bridge.tabs;
  BOOL wantsTabs = tabs.count > 0;
  BOOL hasTabs = self.tabBarTemplate != nil;
  BOOL sameRoot = (rootId == nil && self.installedRootId == nil) ||
                  (rootId != nil && [rootId isEqualToString:self.installedRootId]);
  if (!self.hasInstalledRoot || !sameRoot || wantsTabs != hasTabs) {
    // Different tree or different root kind: rebuild.
    [self installRootTemplate];
    return;
  }
  if (wantsTabs && ![tabs isEqualToArray:self.installedTabs]) {
    [self updateTabBarWithTabs:tabs];
  }
  [self refreshVisibleTemplatesInPlace];
}

- (void)clearRootTemplate {
  if (self.interfaceController == nil) return;
  [self resetInstalledRootState];
  CPListTemplate *empty = [[CPListTemplate alloc] initWithTitle:@"" sections:@[]];
  [self.interfaceController setRootTemplate:empty animated:NO completion:nil];
}

- (void)resetInstalledRootState {
  self.installedRootId = nil;
  self.hasInstalledRoot = NO;
  self.rootListTemplate = nil;
  self.tabBarTemplate = nil;
  self.installedTabs = @[];
  [self.tabTemplatesById removeAllObjects];
  [self.pushedNodes removeAllObjects];
}

#pragma mark - In-place updates

/// Re-request the children of every visible list and update it in place.
- (void)refreshVisibleTemplatesInPlace {
  if (self.rootListTemplate != nil && self.installedRootId != nil) {
    [self reloadTemplate:self.rootListTemplate parentId:self.installedRootId];
  }
  if (self.tabBarTemplate != nil) {
    for (NSDictionary *tab in self.installedTabs) {
      NSString *tabId = tab[@"id"];
      CPListTemplate *t = [self.tabTemplatesById objectForKey:tabId];
      if (t != nil) [self reloadTemplate:t parentId:tabId];
    }
  }
  [self prunePushedNodes];
  for (RNAPCarPlayPushedNode *node in [self.pushedNodes copy]) {
    CPListTemplate *t = node.listTemplate;
    if (t != nil) [self reloadTemplate:t parentId:node.nodeId];
  }
}

/// Ask for `parentId`'s children and show them in `listTemplate`.
- (void)reloadTemplate:(CPListTemplate *)listTemplate parentId:(NSString *)parentId {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  __weak typeof(self) weakSelf = self;
  __weak CPListTemplate *weakTemplate = listTemplate;
  [bridge requestChildrenForParentId:parentId
                          completion:^(NSArray<NSDictionary<NSString *, id> *> *children) {
    CPListTemplate *strongTemplate = weakTemplate;
    if (strongTemplate != nil) {
      [weakSelf showChildren:children inTemplate:strongTemplate parentId:parentId];
    }
  }];
}

/// Update `listTemplate` in place with an answer for `parentId`, then pop
/// pushed lists opened from it whose node disappeared or was renamed.
- (void)showChildren:(NSArray<NSDictionary<NSString *, id> *> *)children
          inTemplate:(CPListTemplate *)listTemplate
            parentId:(NSString *)parentId {
  if (self.interfaceController == nil) return;
  // An empty answer is also what a timed-out request with no snapshot
  // gets. Keep what the driver is looking at rather than blanking the
  // list and popping every screen opened from it.
  if (children.count == 0) return;
  NSDictionary *message = [RNAudioPlayerCarPlayBridge messageInAnswer:children];
  if (message != nil) {
    BOOL empty = [message[@"kind"] isEqual:@"empty"];
    if (!empty && [self rowCountOfTemplate:listTemplate] == 0) {
      // Nothing on screen to keep: the last good answer beats a message.
      NSArray *snapshot = [[RNAudioPlayerCarPlayBridge sharedInstance] snapshotForParentId:parentId];
      if (snapshot.count > 0) {
        [self showChildren:snapshot inTemplate:listTemplate parentId:parentId];
        return;
      }
    }
    NSString *subtitle = message[@"subtitle"];
    listTemplate.emptyViewTitleVariants = @[message[@"title"]];
    listTemplate.emptyViewSubtitleVariants =
        [subtitle isKindOfClass:[NSString class]] ? @[subtitle] : @[];
    // "unavailable" keeps the rows on screen; the message shows only
    // when there are none. CarPlay draws the empty view when sections
    // are set, so they are set again either way.
    [listTemplate updateSections:empty ? @[] : listTemplate.sections];
    if (empty) {
      [self popPushedNodesMissingFromChildren:@[] containerParentId:parentId];
    }
    return;
  }
  listTemplate.emptyViewTitleVariants = @[];
  listTemplate.emptyViewSubtitleVariants = @[];
  [listTemplate updateSections:[self sectionsForChildren:children containerParentId:parentId]];
  [self popPushedNodesMissingFromChildren:children containerParentId:parentId];
}

- (NSUInteger)rowCountOfTemplate:(CPListTemplate *)listTemplate {
  NSUInteger count = 0;
  for (CPListSection *section in listTemplate.sections) {
    count += section.items.count;
  }
  return count;
}

- (void)showLateChildren:(NSArray<NSDictionary<NSString *, id> *> *)children
             forParentId:(NSString *)parentId {
  if (self.rootListTemplate != nil && [self.installedRootId isEqualToString:parentId]) {
    [self showChildren:children inTemplate:self.rootListTemplate parentId:parentId];
  }
  CPListTemplate *tab = [self.tabTemplatesById objectForKey:parentId];
  if (self.tabBarTemplate != nil && tab != nil) {
    [self showChildren:children inTemplate:tab parentId:parentId];
  }
  [self prunePushedNodes];
  for (RNAPCarPlayPushedNode *node in [self.pushedNodes copy]) {
    CPListTemplate *t = node.listTemplate;
    if (t != nil && [node.nodeId isEqualToString:parentId]) {
      [self showChildren:children inTemplate:t parentId:parentId];
    }
  }
}

- (void)prunePushedNodes {
  NSArray *stack = self.interfaceController.templates ?: @[];
  NSIndexSet *gone = [self.pushedNodes indexesOfObjectsPassingTest:^BOOL(RNAPCarPlayPushedNode *node, NSUInteger idx, BOOL *stop) {
    (void)idx; (void)stop;
    CPListTemplate *t = node.listTemplate;
    return t == nil || ![stack containsObject:t];
  }];
  [self.pushedNodes removeObjectsAtIndexes:gone];
}

/// `children` is the new content of `containerParentId`. Pop back to that
/// list when a pushed node opened from it is gone or has a new title.
- (void)popPushedNodesMissingFromChildren:(NSArray<NSDictionary *> *)children
                        containerParentId:(NSString *)containerParentId {
  [self prunePushedNodes];
  for (RNAPCarPlayPushedNode *node in [self.pushedNodes copy]) {
    if (![node.containerParentId isEqualToString:containerParentId]) continue;
    BOOL stillThere = NO;
    for (NSDictionary *child in children) {
      if (![child isKindOfClass:[NSDictionary class]]) continue;
      id childId = child[@"id"];
      id childTitle = child[@"title"];
      if ([childId isKindOfClass:[NSString class]] && [childId isEqualToString:node.nodeId] &&
          [childTitle isKindOfClass:[NSString class]] && [childTitle isEqualToString:node.title]) {
        stillThere = YES;
        break;
      }
    }
    if (stillThere) continue;
    [self popToContainerOfPushedNode:node];
    // Everything above the container is gone now; the rest is pruned on
    // the next pass.
    return;
  }
}

- (void)popToContainerOfPushedNode:(RNAPCarPlayPushedNode *)node {
  CPInterfaceController *controller = self.interfaceController;
  if (controller == nil) return;
  // The container is the pushed list showing `containerParentId`, if any;
  // otherwise it is the root (single list or a tab).
  CPListTemplate *container = nil;
  for (RNAPCarPlayPushedNode *candidate in self.pushedNodes) {
    if (candidate == node) break;
    if ([candidate.nodeId isEqualToString:node.containerParentId]) {
      container = candidate.listTemplate;
    }
  }
  if (container != nil && [controller.templates containsObject:container]) {
    [controller popToTemplate:container animated:YES completion:nil];
  } else {
    [controller popToRootTemplateAnimated:YES completion:nil];
  }
}

/// Apply a changed tab set to the installed tab bar, reusing the list
/// template of every tab id that is still present.
- (void)updateTabBarWithTabs:(NSArray<NSDictionary *> *)tabs {
  CPTabBarTemplate *tabBar = self.tabBarTemplate;
  if (tabBar == nil) return;
  NSMutableArray<CPListTemplate *> *templates = [NSMutableArray arrayWithCapacity:tabs.count];
  NSMapTable<NSString *, CPListTemplate *> *byId = [NSMapTable strongToWeakObjectsMapTable];
  for (NSDictionary *tab in tabs) {
    NSString *tabId = tab[@"id"];
    if (![tabId isKindOfClass:[NSString class]]) continue;
    CPListTemplate *t = [self.tabTemplatesById objectForKey:tabId];
    if (t == nil) {
      t = [self tabListTemplateForTab:tab];
    } else {
      [self configureTabTemplate:t forTab:tab];
    }
    [templates addObject:t];
    [byId setObject:t forKey:tabId];
  }
  self.tabTemplatesById = byId;
  self.installedTabs = tabs;
  [tabBar updateTemplates:templates];
}

#pragma mark - D2b — Now Playing template

/// Push `CPNowPlayingTemplate.sharedTemplate` onto the interface controller
/// stack. Idempotent: if it's already the topmost template, we leave it
/// in place to avoid stacking duplicates on rapid play() calls.
///
/// The template binds to `MPNowPlayingInfoCenter` automatically, which the
/// base library already populates via `NowPlayingInfoController` — so this
/// method does not have to push metadata itself. Apple's
/// `CPNowPlayingButton`s (play/pause, skip forward/back, scrubber) also
/// route through the existing `MPRemoteCommandCenter` registrations that
/// the library wires up in `setupPlayer`, so the buttons "just work"
/// without per-template wiring.
- (void)pushNowPlayingTemplate {
  if (self.interfaceController == nil) return;
  CPNowPlayingTemplate *nowPlaying = [CPNowPlayingTemplate sharedTemplate];
  // Avoid re-pushing if already on top — CarPlay disallows pushing the
  // same template instance twice in a row, and silently no-op'ing here
  // makes the bridge `notifyPlaybackStarted` call safe to fire on every
  // `RCT_EXPORT_METHOD(play:...)` invocation.
  CPTemplate *top = self.interfaceController.topTemplate;
  if (top == nowPlaying) {
    return;
  }
  [self.interfaceController pushTemplate:nowPlaying animated:YES completion:nil];
}

#pragma mark - Root template

- (void)installRootTemplate {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  NSArray *tabs = bridge.tabs;
  [self resetInstalledRootState];
  self.installedRootId = bridge.rootId;
  self.hasInstalledRoot = YES;
  if (tabs.count > 0) {
    [self installTabBarRootTemplateWithTabs:tabs];
  } else {
    [self installListRootTemplate];
  }
}

- (void)installListRootTemplate {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  NSString *rootId = bridge.rootId;
  // One template for the lifetime of this root: it is populated (and later
  // refreshed) with `updateSections:` instead of being replaced.
  CPListTemplate *root = [[CPListTemplate alloc] initWithTitle:@"" sections:@[]];
  self.rootListTemplate = root;
  [self.interfaceController setRootTemplate:root animated:NO completion:nil];
  if (rootId == nil) return;
  [self reloadTemplate:root parentId:rootId];
}

/// Build the list template for one tab descriptor and start loading it.
- (CPListTemplate *)tabListTemplateForTab:(NSDictionary *)tab {
  NSString *tabId = tab[@"id"];
  NSString *title = [tab[@"title"] isKindOfClass:[NSString class]] ? tab[@"title"] : @"";
  CPListTemplate *t = [[CPListTemplate alloc] initWithTitle:title sections:@[]];
  [self configureTabTemplate:t forTab:tab];
  // Lazily populate the tab.
  [self reloadTemplate:t parentId:tabId];
  return t;
}

/// Apply a tab descriptor's title, icon and search button to `t`.
- (void)configureTabTemplate:(CPListTemplate *)t forTab:(NSDictionary *)tab {
  NSString *title = [tab[@"title"] isKindOfClass:[NSString class]] ? tab[@"title"] : @"";
  NSString *iconAsset = tab[@"iconAsset"];
  BOOL searchEnabled = [tab[@"searchTemplate"] boolValue];
  t.tabTitle = title;
  if ([iconAsset isKindOfClass:[NSString class]] && iconAsset.length > 0) {
    UIImage *image = [UIImage imageNamed:iconAsset];
    if (image) {
      t.tabImage = image;
    }
  }
  // D2b: attach a per-tab search button when the descriptor opts in.
  // Tapping the button pushes a `CPSearchTemplate` whose delegate is
  // this scene delegate; queries land in `searchTemplate:updatedSearchText:`
  // below and emerge on the JS side as `BrowseChildrenRequested` with
  // `parentId = "search:<query>"` — the same convention Android Auto's
  // D1b uses, so a single JS resolver branch can serve both surfaces.
  if (searchEnabled) {
    [self attachSearchButtonToTemplate:t];
  } else {
    t.trailingNavigationBarButtons = @[];
  }
}

- (void)installTabBarRootTemplateWithTabs:(NSArray<NSDictionary *> *)tabs {
  NSMutableArray<CPListTemplate *> *tabTemplates = [NSMutableArray arrayWithCapacity:tabs.count];
  NSMapTable<NSString *, CPListTemplate *> *byId = [NSMapTable strongToWeakObjectsMapTable];
  for (NSDictionary *tab in tabs) {
    NSString *tabId = tab[@"id"];
    if (![tabId isKindOfClass:[NSString class]]) continue;
    CPListTemplate *t = [self tabListTemplateForTab:tab];
    [tabTemplates addObject:t];
    [byId setObject:t forKey:tabId];
  }
  CPTabBarTemplate *tabBar = [[CPTabBarTemplate alloc] initWithTemplates:tabTemplates];
  self.tabBarTemplate = tabBar;
  self.tabTemplatesById = byId;
  self.installedTabs = tabs;
  [self.interfaceController setRootTemplate:tabBar animated:NO completion:nil];
}

#pragma mark - D2b — CPSearchTemplate integration

/// Attach a trailing "Search" nav-bar button to the given list template.
/// Tap handler pushes a CPSearchTemplate with us as the delegate.
- (void)attachSearchButtonToTemplate:(CPListTemplate *)template {
  __weak typeof(self) weakSelf = self;
  __weak CPListTemplate *weakTemplate = template;
  CPBarButton *button = [[CPBarButton alloc] initWithTitle:@"Search"
                                                   handler:^(CPBarButton * _Nonnull __unused barButton) {
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) return;
    CPSearchTemplate *search = [[CPSearchTemplate alloc] init];
    search.delegate = strongSelf;
    [strongSelf.interfaceController pushTemplate:search animated:YES completion:nil];
  }];
  (void)weakTemplate;
  template.trailingNavigationBarButtons = @[button];
}

#pragma mark - CPSearchTemplateDelegate

- (void)searchTemplate:(CPSearchTemplate *)searchTemplate
    updatedSearchText:(NSString *)searchText
       completionHandler:(void (^)(NSArray<CPListItem *> * _Nonnull))completionHandler {
  // Empty queries surface as no results (mirrors typical car-dashboard UX).
  // Non-empty queries are forwarded to JS as `BrowseChildrenRequested`
  // with the shared `parentId = "search:<query>"` convention.
  NSString *trimmed = [searchText stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trimmed.length == 0) {
    completionHandler(@[]);
    return;
  }
  NSString *parentId = [@"search:" stringByAppendingString:trimmed];
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  __weak typeof(self) weakSelf = self;
  [bridge requestChildrenForParentId:parentId
                          completion:^(NSArray<NSDictionary *> *children) {
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) {
      completionHandler(@[]);
      return;
    }
    NSMutableArray<CPListItem *> *items = [NSMutableArray arrayWithCapacity:children.count];
    for (NSDictionary *node in children) {
      if (![node isKindOfClass:[NSDictionary class]]) continue;
      // Search results have no container: lists pushed from them are
      // refreshed in place but never popped by an update.
      CPListItem *item = [strongSelf listItemForNode:node containerParentId:nil];
      if (item) [items addObject:item];
    }
    completionHandler(items);
  }];
}

- (void)searchTemplate:(CPSearchTemplate *)searchTemplate
    selectedResult:(CPListItem *)item
    completionHandler:(void (^)(void))completionHandler {
  // The list item's own handler (set in `listItemForNode:`) fires the
  // play/browse intent — we just need to acknowledge to CarPlay.
  if (item.handler) {
    item.handler(item, completionHandler);
  } else {
    completionHandler();
  }
}

- (void)searchTemplateSearchButtonPressed:(CPSearchTemplate *)searchTemplate {
  // The "see all results" affordance. We don't have a dedicated full-list
  // view distinct from the inline results — CarPlay already shows the
  // current result list. No-op to keep behaviour predictable.
}

- (void)searchTemplateButtonPressed:(CPSearchTemplate *)searchTemplate {
  // Pre-iOS 14 selector name; routes to the same no-op.
  [self searchTemplateSearchButtonPressed:searchTemplate];
}

#pragma mark - BrowseNode -> CPListTemplate

/// `containerParentId` is the parent id whose children these are. It is
/// recorded on lists pushed from these items so an in-place update of
/// that parent can tell whether the pushed node still exists.
- (NSArray<CPListSection *> *)sectionsForChildren:(NSArray<NSDictionary *> *)children
                                containerParentId:(nullable NSString *)containerParentId {
  NSMutableArray<CPListItem *> *items = [NSMutableArray arrayWithCapacity:children.count];
  for (NSDictionary *node in children) {
    if (![node isKindOfClass:[NSDictionary class]]) continue;
    CPListItem *item = [self listItemForNode:node containerParentId:containerParentId];
    if (item) [items addObject:item];
  }
  return @[[[CPListSection alloc] initWithItems:items]];
}

- (nullable CPListItem *)listItemForNode:(NSDictionary *)node
                       containerParentId:(nullable NSString *)containerParentId {
  NSString *nodeId = node[@"id"];
  NSString *title = node[@"title"];
  NSString *subtitle = node[@"subtitle"];
  NSString *iconUrl = node[@"iconUrl"];
  BOOL playable = [node[@"playable"] boolValue];
  BOOL browsable = [node[@"browsable"] boolValue];
  if (![nodeId isKindOfClass:[NSString class]] || ![title isKindOfClass:[NSString class]]) {
    return nil;
  }
  CPListItem *item = [[CPListItem alloc] initWithText:title
                                        detailText:[subtitle isKindOfClass:[NSString class]] ? subtitle : nil];
  if (browsable) {
    item.accessoryType = CPListItemAccessoryTypeDisclosureIndicator;
  }
  __weak typeof(self) weakSelf = self;
  item.handler = ^(id<CPSelectableListItem> _Nonnull __unused selectedItem,
                   dispatch_block_t _Nonnull completion) {
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf) {
      completion();
      return;
    }
    if (browsable) {
      [strongSelf pushBrowseTemplateForParentId:nodeId
                                          title:title
                              containerParentId:containerParentId
                                     completion:completion];
    } else if (playable) {
      [strongSelf playItemWithId:nodeId extras:node[@"extras"]];
      completion();
    } else {
      completion();
    }
  };
  if ([iconUrl isKindOfClass:[NSString class]] && iconUrl.length > 0) {
    [self loadIconForItem:item url:iconUrl];
  }
  return item;
}

- (void)pushBrowseTemplateForParentId:(NSString *)parentId
                                title:(NSString *)title
                    containerParentId:(nullable NSString *)containerParentId
                           completion:(dispatch_block_t)completion {
  CPListTemplate *placeholder = [[CPListTemplate alloc] initWithTitle:title sections:@[]];
  RNAPCarPlayPushedNode *record = [RNAPCarPlayPushedNode new];
  record.nodeId = parentId;
  record.title = title;
  record.containerParentId = containerParentId;
  record.listTemplate = placeholder;
  [self prunePushedNodes];
  [self.pushedNodes addObject:record];
  [self.interfaceController pushTemplate:placeholder animated:YES completion:^(BOOL success, NSError * _Nullable error) {
    (void)success; (void)error;
    completion();
  }];
  [self reloadTemplate:placeholder parentId:parentId];
}

- (void)playItemWithId:(NSString *)trackId extras:(id)extras {
  NSMutableDictionary *userInfo = [NSMutableDictionary dictionaryWithObject:trackId forKey:@"id"];
  if ([extras isKindOfClass:[NSDictionary class]]) {
    userInfo[@"extras"] = extras;
  }
  [[NSNotificationCenter defaultCenter] postNotificationName:RNAudioPlayerCarPlayPlayItemNotification
                                                      object:nil
                                                    userInfo:userInfo];
  // D2b: surface the Now Playing template immediately on tap-to-play so
  // the dashboard transitions out of the browse list rather than waiting
  // for the JS handler to round-trip back through `notifyPlaybackStarted`.
  // Idempotent — see `pushNowPlayingTemplate` for why.
  [self pushNowPlayingTemplate];
}

- (void)loadIconForItem:(CPListItem *)item url:(NSString *)urlString {
  NSURL *url = [NSURL URLWithString:urlString];
  if (url == nil) return;

  // 1. Memory-cache fast path: instant, no network, no decode.
  UIImage *cached = [self.iconCache objectForKey:urlString];
  if (cached != nil) {
    item.image = cached;
    return;
  }

  // 2. Tag the row with the URL we're trying to load. CPListItem
  //    instances get reused as the user navigates; if this row's
  //    target URL changes by the time our download completes, we
  //    must NOT paint the stale image. The associated-object tag is
  //    cheap and avoids holding a strong ref outside the closure.
  objc_setAssociatedObject(item, RNTPIconUrlKey, urlString, OBJC_ASSOCIATION_COPY_NONATOMIC);

  __weak typeof(self) weakSelf = self;
  __weak CPListItem *weakItem = item;
  NSURLSessionDataTask *task = [self.imageSession dataTaskWithURL:url
                                                completionHandler:^(NSData * _Nullable data,
                                                                    NSURLResponse * _Nullable response,
                                                                    NSError * _Nullable error) {
    (void)response; (void)error;
    typeof(self) strongSelf = weakSelf;
    if (strongSelf == nil || data == nil) return;

    // Downsample to roughly CarPlay list-thumbnail size (~120pt at
    // @3x ≈ 360px). Decoding a 3000px podcast cover for a tiny row
    // is what made browse navigation slow AND occasionally caused
    // CarPlay to reject oversized images entirely (blank thumb).
    UIImage *image = RNTPDownsampledImage(data, 360.0);
    if (image == nil) return;

    [strongSelf.iconCache setObject:image forKey:urlString];

    dispatch_async(dispatch_get_main_queue(), ^{
      CPListItem *strongItem = weakItem;
      if (strongItem == nil) return;
      // Reuse guard: if the row's target URL changed while we were
      // downloading, don't paint the stale image.
      NSString *want = objc_getAssociatedObject(strongItem, RNTPIconUrlKey);
      if (![want isEqualToString:urlString]) return;
      strongItem.image = image;
    });
  }];
  [task resume];
}

@end
