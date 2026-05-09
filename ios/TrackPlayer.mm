// Modified 2026-05-08 for react-native-audio-player: bridge sleep timer +
// preloadNext / cancelPreload (B3) + presentAirPlayPicker (B2) + AudioCache (C1)
// methods, wire Cast (Chromecast) iOS bridge for feature C3 with runtime class
// lookup so SDK absence is a graceful no-op (replacing the C2-era stubs), add
// D1a no-op stubs for setBrowseTree / clearBrowseTree / provideBrowseChildren
// so the cross-platform TS API compiles on iOS (CarPlay D2 will replace these
// stubs), and rename Swift bridge header to react_native_audio_player-Swift.h
// to match the renamed pod.
// Modified 2026-05-09 for react-native-audio-player: switch the codegen
// bridges for `getPlayWhenReady` and `getActiveTrackIndex` to synchronous
// variants — the TurboModule spec now declares them as sync methods (A.1.a).
#import "TrackPlayer.h"
#import <React/RCTEventEmitter.h>
#import <objc/message.h>

#if __has_include("react_native_audio_player-Swift.h")
#import "react_native_audio_player-Swift.h"
#else
#import "react_native_audio_player/react_native_audio_player-Swift.h"
#endif

// `RNTPCastBridgeProtocol.h` declares both the Cast bridge dispatch
// surface (`RNTPCastBridgeProtocol`) and the inverse event-emitter
// callback protocol (`RNTPCastEventEmitter`). It deliberately does
// NOT import any Google Cast SDK headers, so this always-compiled
// module links cleanly without the Cast SDK.
#import "RNTPCastBridgeProtocol.h"

@interface TrackPlayer () <NativeTrackPlayerImplDelegate, RNTPCastEventEmitter>
@end

@implementation TrackPlayer {
  NativeTrackPlayerImpl *nativeTrackPlayer;
  __weak id<RNTPCastBridgeProtocol> _castBridge; // strong ref held by +sharedInstance; we hold weak.
}

RCT_EXPORT_MODULE()

- (instancetype) init {
  self = [super init];
  if (self) {
    nativeTrackPlayer = [NativeTrackPlayerImpl new];
    // Critical: Register ourselves as the Objective-C bridge's event emitter
    nativeTrackPlayer.delegate = self;
    // Wire Cast bridge if the Cast subspec is linked. We use runtime class
    // lookup so the default subspec doesn't need the Cast SDK headers.
    _castBridge = [self castBridgeOrNil];
    if (_castBridge && [_castBridge respondsToSelector:@selector(setEventEmitter:)]) {
      [_castBridge setEventEmitter:self];
    }
  }
  return self;
}

/**
 * Returns the +[RNTPCastBridge sharedInstance] when the Cast subspec is
 * linked into the host app, or nil. Looking up the class at runtime
 * (rather than `#import`-ing it) keeps the default subspec free of the
 * Cast SDK dependency.
 */
- (nullable id<RNTPCastBridgeProtocol>)castBridgeOrNil {
  Class cls = NSClassFromString(@"RNTPCastBridge");
  if (cls == nil) return nil;
  if (![cls respondsToSelector:@selector(sharedInstance)]) return nil;
  return ((id (*)(Class, SEL))objc_msgSend)(cls, @selector(sharedInstance));
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
    return std::make_shared<facebook::react::NativeTrackPlayerSpecJSI>(params);
}

+ (BOOL)requiresMainQueueSetup {
  return NO;
}


- (void)add:(nonnull NSArray *)tracks insertBeforeIndex:(nonnull NSNumber *)insertBeforeIndex resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer addWithTrackDicts:tracks before:insertBeforeIndex resolve:resolve reject:reject];
}

- (nonnull facebook::react::ModuleConstants<JS::NativeTrackPlayer::Constants::Builder>)constantsToExport {
  return [NativeTrackPlayerImpl constantsToExport];
}

- (void)getActiveTrack:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getActiveTrackWithResolve:resolve reject:reject];
}

- (id)getActiveTrackIndex {
  // Synchronous TurboModule getter (A.1.a). Returns NSNumber or NSNull —
  // both bridge to JS (number | null) without crossing a dispatch boundary.
  return [nativeTrackPlayer getActiveTrackIndexSync];
}

- (nonnull facebook::react::ModuleConstants<JS::NativeTrackPlayer::Constants::Builder>)getConstants {
  return [self constantsToExport];
}

- (NSNumber *)getPlayWhenReady {
  // Synchronous TurboModule getter (A.1.a). Reads `player.playWhenReady`
  // directly off the QueuedAudioPlayer Swift property — no dispatch.
  return [nativeTrackPlayer getPlayWhenReadySync];
}

- (void)getPlaybackState:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getPlaybackStateWithResolve:resolve reject:reject];
}

- (void)getProgress:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getProgressWithResolve:resolve reject:reject];
}

- (void)getQueue:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getQueueWithResolve:resolve reject:reject];
}

- (void)getRate:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getRateWithResolve:resolve reject:reject];
}

- (void)getRepeatMode:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getRepeatModeWithResolve:resolve reject:reject];
}

- (void)getTrack:(double)index resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getTrackWithIndex:index resolve:resolve reject:reject];
}

- (void)getVolume:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getVolumeWithResolve:resolve reject:reject];
}

- (void)load:(nonnull NSDictionary *)track resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer loadWithTrackDict:track resolve:resolve reject:reject];
}

- (void)move:(double)fromIndex toIndex:(double)toIndex resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer moveFromIndex:fromIndex toIndex:toIndex resolve:resolve reject:reject];
}

- (void)pause:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer pauseWithResolve:resolve reject:reject];
}

- (void)play:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer playWithResolve:resolve reject:reject];
}

- (void)remove:(nonnull NSArray *)indexes resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer removeWithTracks:indexes resolve:resolve reject:reject];
}

- (void)removeUpcomingTracks:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer removeUpcomingTracksWithResolve:resolve reject:reject];
}

- (void)reset:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer resetWithResolve:resolve reject:reject];
}

- (void)retry:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer retryWithResolve:resolve reject:reject];
}

- (void)seekBy:(double)offset resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer seekByOffset:offset resolve:resolve reject:reject];
}

- (void)seekTo:(double)position resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer seekToTime:position resolve:resolve reject:reject];
}

- (void)setPlayWhenReady:(BOOL)playWhenReady resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setPlayWhenReadyWithPlayWhenReady:playWhenReady resolve:resolve reject:reject];
}

- (void)setQueue:(nonnull NSArray *)tracks resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setQueueWithTrackDicts:tracks resolve:resolve reject:reject];
}

- (void)setRate:(double)rate resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setRateWithRate:rate resolve:resolve reject:reject];
}

- (void)setRepeatMode:(double)mode resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setRepeatModeWithRepeatMode:@(mode) resolve:resolve reject:reject];
}

- (void)setVolume:(double)level resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setVolumeWithLevel:level resolve:resolve reject:reject];
}

- (void)setupPlayer:(nonnull NSDictionary *)options resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setupPlayer:options resolver:resolve rejecter:reject];
}

- (void)skip:(double)index initialPosition:(nonnull NSNumber *)initialPosition resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer skipTo:index initialTime:initialPosition.doubleValue resolve:resolve reject:reject];
}

- (void)skipToNext:(nonnull NSNumber *)initialPosition resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer skipToNextWithInitialTime:initialPosition.doubleValue resolve:resolve reject:reject];
}

- (void)skipToPrevious:(nonnull NSNumber *)initialPosition resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer skipToPreviousWithInitialTime:initialPosition.doubleValue resolve:resolve reject:reject];
}

- (void)stop:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer stopWithResolve:resolve reject:reject];
}

- (void)updateMetadataForTrack:(double)trackIndex metadata:(nonnull NSDictionary *)metadata resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer updateMetadataFor:trackIndex metadata:metadata resolve:resolve reject:reject];
}

- (void)updateNowPlayingMetadata:(nonnull NSDictionary *)metadata resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer updateNowPlayingMetadataWithMetadata:metadata resolve:resolve reject:reject];
}

- (void)updateOptions:(nonnull NSDictionary *)options resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer updateOptions:options resolver:resolve rejecter:reject];
}

// event listeners
- (void)sendEvent:(NSString *)name body:(id)body {
  [super sendEventWithName:name body:body];
}

- (NSArray<NSString *> *)supportedEvents {
  return [NativeTrackPlayerImpl supportedEvents];
}

/*****************************************
 * Sleep Timer
 *****************************************/
- (void)setSleepTimer:(nullable NSDictionary *)mode resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setSleepTimerWithMode:mode resolve:resolve reject:reject];
}

- (void)getSleepTimer:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getSleepTimerWithResolve:resolve reject:reject];
}

/*****************************************
 * Preloading API (B3)
 *****************************************/
- (void)preloadNext:(double)count resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer preloadNextWithCount:@(count) resolve:resolve reject:reject];
}

- (void)cancelPreload:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer cancelPreloadWithResolve:resolve reject:reject];
}

/*****************************************
 * Audio Cache (C1)
 *****************************************/
- (void)configureAudioCache:(NSDictionary *)config resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  if (config == nil || [(id)config isEqual:[NSNull null]]) {
    [AudioCache.shared disable];
    resolve(nil);
    return;
  }
  NSNumber *maxBytes = config[@"maxBytes"];
  NSNumber *maxItems = config[@"maxItems"];
  NSString *directory = config[@"directory"];
  [AudioCache.shared configureWithMaxBytes:maxBytes
                                  maxItems:maxItems
                                 directory:directory];
  resolve(nil);
}

- (void)prefetch:(nonnull NSString *)url resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [AudioCache.shared prefetchWithUrl:url completion:^(NSError * _Nullable error) {
    if (error) {
      reject(@"prefetch_failed", error.localizedDescription, error);
    } else {
      resolve(nil);
    }
  }];
}

- (void)evictFromCache:(nonnull NSString *)url resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [AudioCache.shared evictWithUrl:url];
  resolve(nil);
}

- (void)clearCache:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [AudioCache.shared clear];
  resolve(nil);
}

- (void)getCacheStats:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  resolve([AudioCache.shared stats]);
}

/*****************************************
 * Android Only Methods (Stubs)
 *****************************************/
- (void)validateOnStartCommandIntent:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  resolve(@(YES));
}
- (void)abandonWakeLock:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  resolve(nil);
}
- (void)acquireWakeLock:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  resolve(nil);
}

/*****************************************
 * AirPlay (B2)
 *****************************************/
- (void)presentAirPlayPicker:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer presentAirPlayPickerWithResolve:resolve reject:reject];
}

/*****************************************
 * Cast (Chromecast / Google Cast) — iOS dispatch.
 *
 * The actual SDK integration lives in `RNTPCastBridge` under the `Cast`
 * subspec (see react-native-audio-player.podspec). When the subspec is
 * not included, `castBridgeOrNil` returns nil and we report the
 * SDK-absent fallback (`'no-devices'`, empty device list, reject
 * connect/disconnect with `cast_unavailable`). This matches the
 * Android-side fallback when the Gradle flag is off.
 *****************************************/
- (void)castGetState:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  id<RNTPCastBridgeProtocol> bridge = [self castBridgeOrNil];
  if (bridge && [bridge respondsToSelector:@selector(getState)]) {
    NSString *state = [bridge getState];
    resolve(state ?: @"no-devices");
    return;
  }
  resolve(@"no-devices");
}
- (void)castGetDevices:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  id<RNTPCastBridgeProtocol> bridge = [self castBridgeOrNil];
  if (bridge && [bridge respondsToSelector:@selector(getDevices)]) {
    NSArray *devices = [bridge getDevices];
    resolve(devices ?: @[]);
    return;
  }
  resolve(@[]);
}
- (void)castConnect:(nonnull NSString *)deviceId resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  id<RNTPCastBridgeProtocol> bridge = [self castBridgeOrNil];
  if (bridge && [bridge respondsToSelector:@selector(connectToDeviceId:)]) {
    BOOL ok = [bridge connectToDeviceId:(deviceId ?: @"")];
    if (ok) {
      resolve(nil);
      return;
    }
    reject(@"cast_unavailable",
           @"Programmatic Cast connect is not supported on iOS — use <CastButton/> to open the system picker",
           nil);
    return;
  }
  reject(@"cast_unavailable", @"Cast SDK is not available on this build", nil);
}
- (void)castDisconnect:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  id<RNTPCastBridgeProtocol> bridge = [self castBridgeOrNil];
  if (bridge && [bridge respondsToSelector:@selector(disconnect)]) {
    [bridge disconnect];
    resolve(nil);
    return;
  }
  // Symmetric with Android: if there's nothing to disconnect, resolve quietly.
  resolve(nil);
}

/*****************************************
 * Browse-tree stubs — wired up natively in D2 (CarPlay).
 * D1a only ships the Android implementation; on iOS the resolver still lives
 * in JS, but the native side does nothing until CarPlay scenes are added.
 *****************************************/
- (void)setBrowseTree:(nonnull NSString *)rootId resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  // no-op for D1a; D2 will route this into a CarPlay scene-delegate cache.
  resolve(nil);
}
- (void)clearBrowseTree:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  resolve(nil);
}
- (void)provideBrowseChildren:(double)requestId children:(nonnull NSArray *)children {
  // no-op until D2 (CarPlay) consumes this on iOS.
}

@end
