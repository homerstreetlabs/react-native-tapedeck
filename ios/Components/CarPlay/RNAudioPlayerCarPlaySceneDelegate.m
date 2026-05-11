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

#import "RNAudioPlayerCarPlaySceneDelegate.h"

#import <CarPlay/CarPlay.h>
#import <Foundation/Foundation.h>

NSString * const RNAudioPlayerCarPlayPlayItemNotification = @"RNAudioPlayerCarPlayPlayItem";

API_AVAILABLE(ios(13.0))
@interface RNAudioPlayerCarPlaySceneDelegate () <CPSearchTemplateDelegate>
@property (nonatomic, strong, nullable) CPInterfaceController *interfaceController;
@property (nonatomic, strong) NSURLSession *imageSession;
@end

@implementation RNAudioPlayerCarPlaySceneDelegate

- (instancetype)init {
  self = [super init];
  if (self) {
    NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    config.timeoutIntervalForRequest = 10.0;
    _imageSession = [NSURLSession sessionWithConfiguration:config];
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
}

- (void)templateApplicationScene:(CPTemplateApplicationScene *)templateApplicationScene
didDisconnectInterfaceController:(CPInterfaceController *)interfaceController {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  if (bridge.sceneHandle == self) {
    bridge.sceneHandle = nil;
  }
  self.interfaceController = nil;
}

#pragma mark - RNAudioPlayerCarPlaySceneHandle

- (void)refreshRootTemplate {
  if (self.interfaceController == nil) return;
  [self installRootTemplate];
}

- (void)clearRootTemplate {
  if (self.interfaceController == nil) return;
  CPListTemplate *empty = [[CPListTemplate alloc] initWithTitle:@"" sections:@[]];
  if (@available(iOS 14.0, *)) {
    [self.interfaceController setRootTemplate:empty animated:NO completion:nil];
  } else {
    [self.interfaceController setRootTemplate:empty animated:NO];
  }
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
  if (@available(iOS 14.0, *)) {
    [self.interfaceController pushTemplate:nowPlaying animated:YES completion:nil];
  } else {
    [self.interfaceController pushTemplate:nowPlaying animated:YES];
  }
}

#pragma mark - Root template

- (void)installRootTemplate {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  NSArray *tabs = bridge.tabs;
  if (tabs.count > 0) {
    [self installTabBarRootTemplateWithTabs:tabs];
  } else {
    [self installListRootTemplate];
  }
}

- (void)installListRootTemplate {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  NSString *rootId = bridge.rootId;
  CPListTemplate *placeholder = [[CPListTemplate alloc] initWithTitle:@"" sections:@[]];
  if (@available(iOS 14.0, *)) {
    [self.interfaceController setRootTemplate:placeholder animated:NO completion:nil];
  } else {
    [self.interfaceController setRootTemplate:placeholder animated:NO];
  }
  if (rootId == nil) return;
  __weak typeof(self) weakSelf = self;
  [bridge requestChildrenForParentId:rootId
                          completion:^(NSArray<NSDictionary *> *children) {
    typeof(self) strongSelf = weakSelf;
    if (!strongSelf || strongSelf.interfaceController == nil) return;
    CPListTemplate *populated = [strongSelf listTemplateWithTitle:@"" children:children];
    if (@available(iOS 14.0, *)) {
      [strongSelf.interfaceController setRootTemplate:populated animated:NO completion:nil];
    } else {
      [strongSelf.interfaceController setRootTemplate:populated animated:NO];
    }
  }];
}

- (void)installTabBarRootTemplateWithTabs:(NSArray<NSDictionary *> *)tabs {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  NSMutableArray<CPListTemplate *> *tabTemplates = [NSMutableArray arrayWithCapacity:tabs.count];
  for (NSDictionary *tab in tabs) {
    NSString *tabId = tab[@"id"];
    NSString *title = tab[@"title"] ?: @"";
    NSString *iconAsset = tab[@"iconAsset"];
    BOOL searchEnabled = [tab[@"searchTemplate"] boolValue];
    if (![tabId isKindOfClass:[NSString class]]) continue;
    CPListTemplate *t = [self listTemplateWithTitle:title children:@[]];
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
    }
    [tabTemplates addObject:t];
    // Lazily populate each tab.
    __weak typeof(self) weakSelf = self;
    __weak CPListTemplate *weakTemplate = t;
    [bridge requestChildrenForParentId:tabId
                            completion:^(NSArray<NSDictionary *> *children) {
      typeof(self) strongSelf = weakSelf;
      CPListTemplate *strongTemplate = weakTemplate;
      if (!strongSelf || !strongTemplate) return;
      NSArray<CPListSection *> *sections = [strongSelf sectionsForChildren:children];
      [strongTemplate updateSections:sections];
    }];
  }
  CPTabBarTemplate *tabBar = [[CPTabBarTemplate alloc] initWithTemplates:tabTemplates];
  if (@available(iOS 14.0, *)) {
    [self.interfaceController setRootTemplate:tabBar animated:NO completion:nil];
  } else {
    [self.interfaceController setRootTemplate:tabBar animated:NO];
  }
}

#pragma mark - D2b — CPSearchTemplate integration

/// Attach a trailing "Search" nav-bar button to the given list template.
/// Tap handler pushes a CPSearchTemplate with us as the delegate.
- (void)attachSearchButtonToTemplate:(CPListTemplate *)template {
  __weak typeof(self) weakSelf = self;
  __weak CPListTemplate *weakTemplate = template;
  CPBarButton *button;
  if (@available(iOS 14.0, *)) {
    button = [[CPBarButton alloc] initWithTitle:@"Search"
                                        handler:^(CPBarButton * _Nonnull __unused barButton) {
      typeof(self) strongSelf = weakSelf;
      if (!strongSelf) return;
      CPSearchTemplate *search = [[CPSearchTemplate alloc] init];
      search.delegate = strongSelf;
      [strongSelf.interfaceController pushTemplate:search animated:YES completion:nil];
    }];
  } else {
    // iOS 13 used CPBarButtonType + handler initializer.
    button = [[CPBarButton alloc] initWithType:CPBarButtonTypeText
                                       handler:^(CPBarButton * _Nonnull __unused barButton) {
      typeof(self) strongSelf = weakSelf;
      if (!strongSelf) return;
      CPSearchTemplate *search = [[CPSearchTemplate alloc] init];
      search.delegate = strongSelf;
      [strongSelf.interfaceController pushTemplate:search animated:YES];
    }];
    button.title = @"Search";
  }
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
      CPListItem *item = [strongSelf listItemForNode:node];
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

- (CPListTemplate *)listTemplateWithTitle:(NSString *)title
                                 children:(NSArray<NSDictionary *> *)children {
  NSArray<CPListSection *> *sections = [self sectionsForChildren:children];
  CPListTemplate *t = [[CPListTemplate alloc] initWithTitle:title sections:sections];
  return t;
}

- (NSArray<CPListSection *> *)sectionsForChildren:(NSArray<NSDictionary *> *)children {
  NSMutableArray<CPListItem *> *items = [NSMutableArray arrayWithCapacity:children.count];
  for (NSDictionary *node in children) {
    if (![node isKindOfClass:[NSDictionary class]]) continue;
    CPListItem *item = [self listItemForNode:node];
    if (item) [items addObject:item];
  }
  return @[[[CPListSection alloc] initWithItems:items]];
}

- (nullable CPListItem *)listItemForNode:(NSDictionary *)node {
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
      [strongSelf pushBrowseTemplateForParentId:nodeId title:title completion:completion];
    } else if (playable) {
      [strongSelf playItemWithId:nodeId];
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
                           completion:(dispatch_block_t)completion {
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  CPListTemplate *placeholder = [[CPListTemplate alloc] initWithTitle:title sections:@[]];
  __weak typeof(self) weakSelf = self;
  __weak CPListTemplate *weakPlaceholder = placeholder;
  if (@available(iOS 14.0, *)) {
    [self.interfaceController pushTemplate:placeholder animated:YES completion:^(BOOL success, NSError * _Nullable error) {
      (void)success; (void)error;
      completion();
    }];
  } else {
    [self.interfaceController pushTemplate:placeholder animated:YES];
    completion();
  }
  [bridge requestChildrenForParentId:parentId
                          completion:^(NSArray<NSDictionary *> *children) {
    typeof(self) strongSelf = weakSelf;
    CPListTemplate *strongPlaceholder = weakPlaceholder;
    if (!strongSelf || !strongPlaceholder) return;
    NSArray<CPListSection *> *sections = [strongSelf sectionsForChildren:children];
    [strongPlaceholder updateSections:sections];
  }];
}

- (void)playItemWithId:(NSString *)trackId {
  // Bounce the play intent up to the JS layer via a host-app
  // notification. `TrackPlayer.mm` re-emits this as the existing
  // `RemotePlayId` event, mirroring how Android Auto's tap-to-play path
  // already lands on the consumer's `RemotePlayId` listener. We use
  // NSNotificationCenter rather than holding a TurboModule reference
  // because the scene delegate has no clean way to reach the RN bridge
  // instance, and `NSNotificationCenter` keeps the coupling loose.
  [[NSNotificationCenter defaultCenter] postNotificationName:RNAudioPlayerCarPlayPlayItemNotification
                                                      object:nil
                                                    userInfo:@{ @"id": trackId }];
  // D2b: surface the Now Playing template immediately on tap-to-play so
  // the dashboard transitions out of the browse list rather than waiting
  // for the JS handler to round-trip back through `notifyPlaybackStarted`.
  // Idempotent — see `pushNowPlayingTemplate` for why.
  [self pushNowPlayingTemplate];
}

- (void)loadIconForItem:(CPListItem *)item url:(NSString *)urlString {
  NSURL *url = [NSURL URLWithString:urlString];
  if (url == nil) return;
  NSURLSessionDataTask *task = [self.imageSession dataTaskWithURL:url
                                                completionHandler:^(NSData * _Nullable data,
                                                                    NSURLResponse * _Nullable response,
                                                                    NSError * _Nullable error) {
    (void)response; (void)error;
    if (data == nil) return;
    UIImage *image = [UIImage imageWithData:data];
    if (image == nil) return;
    dispatch_async(dispatch_get_main_queue(), ^{
      [item setImage:image];
    });
  }];
  [task resume];
}

@end
