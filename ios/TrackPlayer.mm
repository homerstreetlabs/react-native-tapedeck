// Modified 2026-05-08 for react-native-audio-player: bridge sleep timer +
// preloadNext / cancelPreload (B3) + presentAirPlayPicker (B2) + AudioCache (C1)
// methods, wire Cast (Chromecast) iOS bridge for feature C3 with runtime class
// lookup so SDK absence is a graceful no-op (replacing the C2-era stubs),
// implement D2a CarPlay foundation: replace the D1a no-op stubs for
// setBrowseTree / clearBrowseTree / provideBrowseChildren with calls into the
// shared `RNAudioPlayerCarPlayBridge`, add `setCarPlayTabs:` and the
// `RemotePlayId` re-emit observer for the CarPlay play-item notification.
// Rename Swift bridge header to react_native_audio_player-Swift.h to match
// the renamed pod.
// Modified 2026-05-09 for react-native-audio-player: switch the codegen
// bridges for `getPlayWhenReady` and `getActiveTrackIndex` to synchronous
// variants — the TurboModule spec now declares them as sync methods (A.1.a).
// Modified 2026-05-11 for react-native-audio-player: D2b CarPlay polish —
// the `play:` method now also fires `notifyPlaybackStarted` on the
// CarPlay bridge so the scene delegate can push `CPNowPlayingTemplate`
// onto its interface controller. `setPlayWhenReady:` does the same when
// the new value is `YES`, so JS callers that prefer the playWhenReady
// setter also surface the Now Playing UI in CarPlay.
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

// CarPlay (D2a). The bridge header does NOT pull in CarPlay.framework
// (that's confined to the scene delegate), so this always-compiled
// TurboModule is safe to link on non-entitled builds.
#import "RNAudioPlayerCarPlayBridge.h"

// Forward-declare the CarPlay play-item notification name so we can
// subscribe without importing the scene delegate header (which itself
// imports CarPlay.framework — kept out of this file to avoid pulling
// CarPlay into every consumer's link line).
extern NSString * const RNAudioPlayerCarPlayPlayItemNotification;

@interface TrackPlayer () <NativeTrackPlayerImplDelegate, RNTPCastEventEmitter, RNAudioPlayerCarPlayEventEmitter>
@end

@implementation TrackPlayer {
  NativeTrackPlayerImpl *nativeTrackPlayer;
  dispatch_queue_t _methodQueue;
  __weak id<RNTPCastBridgeProtocol> _castBridge; // strong ref held by +sharedInstance; we hold weak.
}

RCT_EXPORT_MODULE()

- (instancetype) init {
  self = [super init];
  if (self) {
    _methodQueue = dispatch_queue_create("com.anojht.audioplayer.trackplayer", DISPATCH_QUEUE_SERIAL);
    nativeTrackPlayer = [NativeTrackPlayerImpl new];
    // Critical: Register ourselves as the Objective-C bridge's event emitter
    nativeTrackPlayer.delegate = self;
    // Wire Cast bridge if the Cast subspec is linked. We use runtime class
    // lookup so the default subspec doesn't need the Cast SDK headers.
    _castBridge = [self castBridgeOrNil];
    if (_castBridge && [_castBridge respondsToSelector:@selector(setEventEmitter:)]) {
      [_castBridge setEventEmitter:self];
    }
    // Wire CarPlay bridge (D2a). This is unconditional — the bridge does
    // not import CarPlay.framework. The scene delegate registers itself
    // with the bridge separately when CarPlay actually connects.
    [RNAudioPlayerCarPlayBridge sharedInstance].eventEmitter = self;
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(handleCarPlayPlayItemNotification:)
                                                 name:@"RNAudioPlayerCarPlayPlayItem"
                                               object:nil];
  }
  return self;
}

- (void)dealloc {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  RNAudioPlayerCarPlayBridge *bridge = [RNAudioPlayerCarPlayBridge sharedInstance];
  if (bridge.eventEmitter == self) {
    bridge.eventEmitter = nil;
  }
}

// Re-emits the CarPlay scene delegate's tap-on-playable as the existing
// `RemotePlayId` event, so consumer apps that already listen for
// `RemotePlayId` (the same hook Android Auto uses) handle CarPlay taps
// without any additional wiring.
- (void)handleCarPlayPlayItemNotification:(NSNotification *)notification {
  NSString *trackId = notification.userInfo[@"id"];
  if (![trackId isKindOfClass:[NSString class]]) return;
  NSMutableDictionary *body = [NSMutableDictionary dictionaryWithObject:trackId forKey:@"id"];
  id extras = notification.userInfo[@"extras"];
  if ([extras isKindOfClass:[NSDictionary class]]) {
    body[@"extras"] = extras;
  }
  [self sendEventWithName:@"remote-play-id" body:body];
}

// MARK: - RNAudioPlayerCarPlayEventEmitter

- (void)sendCarPlayEvent:(NSString *)name body:(id)body {
  [self sendEventWithName:name body:body];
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

// A private serial queue rather than the TurboModule queue shared with
// other modules, so a sync getter waits only behind TrackPlayer's own
// calls. No block on this queue may wait on the main or JS thread: the
// main thread can wait on JS, and JS may be waiting here in a getter.
- (dispatch_queue_t)methodQueue {
  return _methodQueue;
}

// Runs a sync getter after every call JS already dispatched to this
// module, so `setQueue(q); getQueue()` without an `await` reads `q`. The
// not-initialized NSException is rethrown on the JS thread instead of
// unwinding through libdispatch.
- (id)readAfterPendingCalls:(id (^)(void))read {
  __block id result = nil;
  __block NSException *exception = nil;
  dispatch_sync(_methodQueue, ^{
    @try {
      result = read();
    } @catch (NSException *e) {
      exception = e;
    }
  });
  if (exception) {
    @throw exception;
  }
  return result;
}

- (void)add:(nonnull NSArray *)tracks insertBeforeIndex:(nonnull NSNumber *)insertBeforeIndex resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer addWithTrackDicts:tracks before:insertBeforeIndex resolve:resolve reject:reject];
}

- (nonnull facebook::react::ModuleConstants<JS::NativeTrackPlayer::Constants::Builder>)constantsToExport {
  return (facebook::react::ModuleConstants<JS::NativeTrackPlayer::Constants::Builder>)[NativeTrackPlayerImpl constantsToExport];
}

- (void)getActiveTrack:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getActiveTrackWithResolve:resolve reject:reject];
}

- (id)getActiveTrackIndex {
  // Synchronous TurboModule getter (A.1.a). Returns NSNumber or NSNull,
  // which bridge to JS as number | null.
  return [self readAfterPendingCalls:^id {
    return [self->nativeTrackPlayer getActiveTrackIndexSync];
  }];
}

- (nonnull facebook::react::ModuleConstants<JS::NativeTrackPlayer::Constants::Builder>)getConstants {
  return [self constantsToExport];
}

- (NSNumber *)getPlayWhenReady {
  // Synchronous TurboModule getter (A.1.a). Reads `player.playWhenReady`.
  return [self readAfterPendingCalls:^id {
    return [self->nativeTrackPlayer getPlayWhenReadySync];
  }];
}

- (void)getPlaybackState:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getPlaybackStateWithResolve:resolve reject:reject];
}

- (NSDictionary *)getProgress {
  // Synchronous TurboModule getter. Reads currentTime / duration /
  // bufferedPosition off the QueuedAudioPlayer Swift properties.
  return [self readAfterPendingCalls:^id {
    return [self->nativeTrackPlayer getProgressSync];
  }];
}

- (NSArray *)getQueue {
  // Synchronous queue snapshot. Iterates player.items and serialises
  // each Track via toObject().
  return [self readAfterPendingCalls:^id {
    return [self->nativeTrackPlayer getQueueSync];
  }];
}

- (NSNumber *)isPlaying {
  // Synchronous TurboModule getter. Returns true iff playerState == .playing.
  return [self readAfterPendingCalls:^id {
    return [self->nativeTrackPlayer isPlayingSync];
  }];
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
  if ([nativeTrackPlayer playWithResolve:resolve reject:reject]) {
    // D2b: notify the CarPlay bridge so a connected scene delegate pushes
    // `CPNowPlayingTemplate` onto its interface controller. The bridge
    // no-ops when no scene is connected and the push is idempotent.
    [[RNAudioPlayerCarPlayBridge sharedInstance] notifyPlaybackStarted];
  }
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

- (void)seekToLiveEdge:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer seekToLiveEdgeWithResolve:resolve reject:reject];
}

- (void)seekTo:(double)position resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer seekToTime:position resolve:resolve reject:reject];
}

- (void)setPlayWhenReady:(BOOL)playWhenReady resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer setPlayWhenReadyWithPlayWhenReady:playWhenReady resolve:resolve reject:reject];
  // D2b: when the consumer flips `playWhenReady` to YES (the imperative
  // alternative to `play()`), surface the Now Playing template too.
  if (playWhenReady) {
    [[RNAudioPlayerCarPlayBridge sharedInstance] notifyPlaybackStarted];
  }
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

- (void)invalidate {
  [super invalidate];
  [nativeTrackPlayer invalidate];
}

- (void)setHandledRemoteEvents:(NSArray *)eventNames {
  NSMutableArray<NSString *> *names = [NSMutableArray arrayWithCapacity:eventNames.count];
  for (id name in eventNames) {
    if ([name isKindOfClass:[NSString class]]) [names addObject:name];
  }
  [nativeTrackPlayer setHandledRemoteEvents:names];
}

- (void)setListenerPending:(BOOL)pending {
  [nativeTrackPlayer setListenerPending:pending];
}

// Root children styles are an Android Auto layout option.
- (void)setBrowseRootChildrenStyle:(NSDictionary *)style {}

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

- (void)prefetch:(nonnull NSString *)url cacheKey:(nonnull NSString *)cacheKey resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  // Download from the real URL; store under the (possibly transformed) key.
  [AudioCache.shared prefetchWithUrl:url cacheKey:cacheKey completion:^(NSError * _Nullable error) {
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
 * Progress Sync (PR 4 — per-track position cache).
 *
 * Persistence lives in NSUserDefaults under a single top-level key
 * (`com.anojht.audioplayer.progressSync`) whose value is a
 * dictionary `{trackId : {positionSec, durationSec, updatedAt}}`.
 * UserDefaults is the right primitive here: it's atomic, survives
 * suspend/resume, costs nothing for the ≤ 100-entry working set apps
 * typically have, and synchronises to disk automatically — we don't
 * need the heavier Core Data / file machinery the AudioCache uses.
 *
 * The HTTP scheduler that drives POSTs runs JS-side; the only thing
 * we need from native is durability across hard kills.
 *****************************************/
static NSString *const RNAPProgressSyncDefaultsKey = @"com.anojht.audioplayer.progressSync";

- (void)progressSyncPersist:(nonnull NSString *)trackId
                positionSec:(double)positionSec
                durationSec:(double)durationSec
                    resolve:(nonnull RCTPromiseResolveBlock)resolve
                     reject:(nonnull RCTPromiseRejectBlock)reject {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  NSDictionary *existing = [defaults dictionaryForKey:RNAPProgressSyncDefaultsKey] ?: @{};
  NSMutableDictionary *next = [existing mutableCopy];
  next[trackId] = @{
    @"positionSec": @(positionSec),
    @"durationSec": @(durationSec),
    @"updatedAt": @([[NSDate date] timeIntervalSince1970] * 1000.0),
  };
  [defaults setObject:next forKey:RNAPProgressSyncDefaultsKey];
  resolve(nil);
}

- (void)progressSyncGetPersisted:(nonnull NSString *)trackId
                         resolve:(nonnull RCTPromiseResolveBlock)resolve
                          reject:(nonnull RCTPromiseRejectBlock)reject {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  NSDictionary *all = [defaults dictionaryForKey:RNAPProgressSyncDefaultsKey];
  if (all == nil) {
    resolve([NSNull null]);
    return;
  }
  id entry = all[trackId];
  if (entry == nil || ![entry isKindOfClass:[NSDictionary class]]) {
    resolve([NSNull null]);
    return;
  }
  resolve(entry);
}

- (void)progressSyncClearPersisted:(NSString *)trackId
                           resolve:(nonnull RCTPromiseResolveBlock)resolve
                            reject:(nonnull RCTPromiseRejectBlock)reject {
  NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
  if (trackId == nil || [(id)trackId isEqual:[NSNull null]]) {
    [defaults removeObjectForKey:RNAPProgressSyncDefaultsKey];
    resolve(nil);
    return;
  }
  NSDictionary *existing = [defaults dictionaryForKey:RNAPProgressSyncDefaultsKey];
  if (existing == nil) {
    resolve(nil);
    return;
  }
  NSMutableDictionary *next = [existing mutableCopy];
  [next removeObjectForKey:trackId];
  [defaults setObject:next forKey:RNAPProgressSyncDefaultsKey];
  resolve(nil);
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
 * Audio route — current output device(s). Sync getter reads from the
 * AudioRouteMonitor mirror; async getter re-queries and includes inputs.
 *****************************************/
- (NSArray *)getAudioRoute {
  return [nativeTrackPlayer getAudioRouteSync];
}

- (void)getAudioRouteAsync:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [nativeTrackPlayer getAudioRouteAsyncWithResolve:resolve reject:reject];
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
 * Browse-tree (D1a TS API + D2a CarPlay implementation on iOS).
 *
 * The browse-tree TurboModule methods are cross-platform — Android wires
 * them into `RNAudioPlayerBrowserService` for Android Auto, iOS wires
 * them into `RNAudioPlayerCarPlayBridge` for CarPlay. The JS-side
 * resolver-wrapper in `src/trackPlayer.ts` is the same on both
 * platforms; only the native consumer differs.
 *
 * On non-entitled iOS builds (no `com.apple.developer.carplay-audio`),
 * these methods still work — they just store state in the bridge that
 * is never consulted, because no CarPlay scene ever connects. The host
 * process is unaffected.
 *****************************************/
- (void)setBrowseTree:(nonnull NSString *)rootId resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [[RNAudioPlayerCarPlayBridge sharedInstance] setRootId:rootId];
  resolve(nil);
}
- (void)clearBrowseTree:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [[RNAudioPlayerCarPlayBridge sharedInstance] clearBrowseState];
  resolve(nil);
}
- (void)getBrowseTreeInfo:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  resolve([[RNAudioPlayerCarPlayBridge sharedInstance] browseTreeInfo]);
}
- (void)provideBrowseChildren:(double)requestId children:(nonnull NSArray *)children {
  [[RNAudioPlayerCarPlayBridge sharedInstance] provideChildren:children
                                                     requestId:(NSInteger)requestId];
}

/*****************************************
 * CarPlay tabs (D2a). iOS-only public API; the JS wrapper short-circuits
 * the call on Android. Storing tabs on the bridge applies them to a
 * connected CarPlay scene (if any) immediately, or caches them for the
 * next connection. Pass an empty array to fall back to the single-list
 * root template.
 *****************************************/
- (void)setCarPlayTabs:(nonnull NSArray *)tabs resolve:(nonnull RCTPromiseResolveBlock)resolve reject:(nonnull RCTPromiseRejectBlock)reject {
  [[RNAudioPlayerCarPlayBridge sharedInstance] setTabs:tabs];
  resolve(nil);
}

@end
