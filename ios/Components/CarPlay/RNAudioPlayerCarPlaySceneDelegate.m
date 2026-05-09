// RNAudioPlayerCarPlaySceneDelegate.m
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
@interface RNAudioPlayerCarPlaySceneDelegate ()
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
    if (![tabId isKindOfClass:[NSString class]]) continue;
    CPListTemplate *t = [self listTemplateWithTitle:title children:@[]];
    t.tabTitle = title;
    if ([iconAsset isKindOfClass:[NSString class]] && iconAsset.length > 0) {
      UIImage *image = [UIImage imageNamed:iconAsset];
      if (image) {
        t.tabImage = image;
      }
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
