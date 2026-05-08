// RNTPCastBridge.mm
//
// Concrete implementation of the Cast (Google Cast / Chromecast) bridge.
//
// This file lives under the `Cast` subspec (see react-native-audio-player.podspec).
// It is only compiled when the consumer app opts into the Cast subspec, in
// which case `RNAP_CAST_ENABLED` is defined and the `google-cast-sdk` Pod
// is linked. When the subspec is not included, the always-compiled
// `TrackPlayer.mm` discovers the absence of `RNTPCastBridge` via
// `NSClassFromString` and reports the SDK-absent fallback (`'no-devices'`).
//
// Mirror of `CastBridge.kt` on Android. Same JS-facing semantics: read
// state, list connected device, programmatic connect rejected with
// `cast_unavailable` (the Cast SDK doesn't expose that on iOS), and
// disconnect ends the active session.

#if RNAP_CAST_ENABLED

#import <Foundation/Foundation.h>
#import <GoogleCast/GoogleCast.h>

static NSString *const kRNTPCastStateNoDevices = @"no-devices";
static NSString *const kRNTPCastStateAvailable = @"available";
static NSString *const kRNTPCastStateConnecting = @"connecting";
static NSString *const kRNTPCastStateConnected = @"connected";

static NSString *const kRNTPCastEventStateChanged = @"cast-state-changed";
static NSString *const kRNTPCastEventDeviceConnected = @"cast-device-connected";
static NSString *const kRNTPCastEventDeviceDisconnected = @"cast-device-disconnected";

@protocol RNTPCastEventEmitter <NSObject>
- (void)sendEvent:(NSString *)name body:(nullable id)body;
@end

@interface RNTPCastBridge : NSObject <GCKCastStateListener, GCKSessionManagerListener>

@property (nonatomic, readonly) BOOL sdkAvailable;
@property (nonatomic, weak, nullable) id<RNTPCastEventEmitter> eventEmitter;

+ (instancetype)sharedInstance;
- (NSString *)getState;
- (NSArray<NSDictionary *> *)getDevices;
- (BOOL)connectToDeviceId:(NSString *)deviceId;
- (BOOL)disconnect;

@end

@interface RNTPCastBridge ()
@property (nonatomic, copy) NSString *lastState;
@property (nonatomic, strong, nullable) NSDictionary *lastConnectedDevice;
@property (nonatomic, assign) BOOL sdkAvailable;
@end

@implementation RNTPCastBridge

+ (instancetype)sharedInstance {
  static RNTPCastBridge *instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[RNTPCastBridge alloc] init];
  });
  return instance;
}

- (instancetype)init {
  self = [super init];
  if (self) {
    _lastState = kRNTPCastStateNoDevices;
    _sdkAvailable = [self bootstrapCastContext];
  }
  return self;
}

- (BOOL)bootstrapCastContext {
  // The host app or our default options provider is responsible for
  // calling `GCKCastContext.setSharedInstanceWithOptions:` once at app
  // startup. If neither has happened yet, try to bootstrap with the
  // bundled `RNTPCastOptionsProviderImpl`.
  if (![GCKCastContext isSharedInstanceInitialized]) {
    @try {
      Class providerCls = NSClassFromString(@"RNTPCastOptionsProviderImpl");
      if (providerCls != nil) {
        id provider = [[providerCls alloc] init];
        SEL sel = NSSelectorFromString(@"castOptions");
        if ([provider respondsToSelector:sel]) {
          IMP imp = [provider methodForSelector:sel];
          GCKCastOptions *(*fn)(id, SEL) = (GCKCastOptions *(*)(id, SEL))imp;
          GCKCastOptions *options = fn(provider, sel);
          if (options != nil) {
            [GCKCastContext setSharedInstanceWithOptions:options];
          }
        }
      }
    } @catch (NSException *exception) {
      // Swallow — fall back to whatever the host app set up (or nothing).
    }
  }

  if (![GCKCastContext isSharedInstanceInitialized]) {
    return NO;
  }

  GCKCastContext *ctx = [GCKCastContext sharedInstance];
  [ctx addCastStateListener:self];
  [ctx.sessionManager addListener:self];
  self.lastState = [self mapCastState:ctx.castState];
  return YES;
}

- (NSString *)getState {
  if (!self.sdkAvailable) return kRNTPCastStateNoDevices;
  if (![GCKCastContext isSharedInstanceInitialized]) return kRNTPCastStateNoDevices;
  GCKCastState raw = [GCKCastContext sharedInstance].castState;
  return [self mapCastState:raw];
}

- (NSArray<NSDictionary *> *)getDevices {
  NSMutableArray<NSDictionary *> *result = [NSMutableArray array];
  if (!self.sdkAvailable) return result;
  if (![GCKCastContext isSharedInstanceInitialized]) return result;
  GCKSession *session = [GCKCastContext sharedInstance].sessionManager.currentSession;
  if ([session isKindOfClass:[GCKCastSession class]]) {
    NSDictionary *map = [self deviceMapFromCastSession:(GCKCastSession *)session];
    if (map != nil) [result addObject:map];
  }
  return result;
}

- (BOOL)connectToDeviceId:(NSString *)deviceId {
  // The Cast SDK on iOS does not expose a stable, documented
  // programmatic-connect API. Match Android: return NO so the JS layer
  // rejects with `cast_unavailable`. Users tap `<CastButton/>` which
  // invokes the system picker.
  return NO;
}

- (BOOL)disconnect {
  if (!self.sdkAvailable) return NO;
  if (![GCKCastContext isSharedInstanceInitialized]) return NO;
  return [[GCKCastContext sharedInstance].sessionManager endSessionAndStopCasting:YES];
}

#pragma mark - Helpers

- (NSString *)mapCastState:(GCKCastState)state {
  switch (state) {
    case GCKCastStateNoDevicesAvailable: return kRNTPCastStateNoDevices;
    case GCKCastStateNotConnected: return kRNTPCastStateAvailable;
    case GCKCastStateConnecting: return kRNTPCastStateConnecting;
    case GCKCastStateConnected: return kRNTPCastStateConnected;
  }
  return kRNTPCastStateNoDevices;
}

- (nullable NSDictionary *)deviceMapFromCastSession:(GCKCastSession *)session {
  GCKDevice *device = session.device;
  if (device == nil) return nil;
  NSMutableDictionary *map = [NSMutableDictionary dictionary];
  map[@"id"] = device.deviceID ?: @"";
  map[@"name"] = device.friendlyName ?: @"";
  if (device.modelName != nil) map[@"modelName"] = device.modelName;
  return map;
}

- (void)dispatchEvent:(NSString *)name body:(nullable id)body {
  id<RNTPCastEventEmitter> emitter = self.eventEmitter;
  if (emitter == nil) return;
  [emitter sendEvent:name body:body];
}

#pragma mark - GCKCastStateListener

- (void)castStateDidChange:(GCKCastState)newState {
  NSString *mapped = [self mapCastState:newState];
  if ([mapped isEqualToString:self.lastState]) return;
  BOOL wasConnected = [self.lastState isEqualToString:kRNTPCastStateConnected];
  self.lastState = mapped;
  [self dispatchEvent:kRNTPCastEventStateChanged body:@{ @"state": mapped }];

  if ([mapped isEqualToString:kRNTPCastStateConnected]) {
    NSDictionary *device = nil;
    GCKSession *session = [GCKCastContext sharedInstance].sessionManager.currentSession;
    if ([session isKindOfClass:[GCKCastSession class]]) {
      device = [self deviceMapFromCastSession:(GCKCastSession *)session];
    }
    self.lastConnectedDevice = device;
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    if (device != nil) payload[@"device"] = device;
    [self dispatchEvent:kRNTPCastEventDeviceConnected body:payload];
  } else if (wasConnected) {
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    if (self.lastConnectedDevice != nil) payload[@"device"] = self.lastConnectedDevice;
    [self dispatchEvent:kRNTPCastEventDeviceDisconnected body:payload];
    self.lastConnectedDevice = nil;
  }
}

#pragma mark - GCKSessionManagerListener (events handled centrally via castStateDidChange)

- (void)sessionManager:(GCKSessionManager *)sessionManager didStartSession:(GCKSession *)session {
  // No-op: castStateDidChange handles the state transition + connected event.
}

- (void)sessionManager:(GCKSessionManager *)sessionManager didEndSession:(GCKSession *)session withError:(NSError *)error {
  // No-op: castStateDidChange handles the state transition + disconnected event.
}

@end

#endif // RNAP_CAST_ENABLED
