// RNAudioPlayerCarPlayBridge.h
//
// Modified 2026-05-11 for react-native-audio-player: D2b adds the
// `pushNowPlayingTemplate` hook (so JS-initiated `play()` causes the
// scene delegate to surface `CPNowPlayingTemplate`) and the
// `searchTemplate` hint on the tab descriptor (so the scene delegate
// can attach a `CPSearchTemplate` per-tab). The wire shape for search
// reuses `BrowseChildrenRequested` with `parentId = "search:<query>"` —
// the convention is shared with the Android Auto D1b path so a single
// JS resolver branch can serve both surfaces.
//
// Process-wide bridge between the always-resident TurboModule
// (`TrackPlayer.mm`) and the per-scene `RNAudioPlayerCarPlaySceneDelegate`
// for CarPlay (D2a / D2b).
//
// Why a singleton: the CarPlay scene delegate is instantiated by UIKit when
// CarPlay connects, which can happen at any time relative to the React
// runtime (before, during, or after JS has registered its browse tree).
// The TurboModule can't directly hold a reference to the scene delegate,
// and the scene delegate can't directly hold a reference to the
// TurboModule (which is owned by RN's bridge lifecycle). The shared
// singleton brokers state and dispatch in both directions.
//
// Event-emitter callback semantics mirror the C3 Cast bridge —
// `setEventEmitter:` lets the TurboModule register itself; the bridge
// fires `browse-children-requested` events with `{ parentId, requestId }`
// payloads, and the JS resolver replies via the existing
// `provideBrowseChildren(requestId, children)` TurboModule method which
// the TurboModule then forwards to `provideChildren:requestId:` here.
//
// Entitlement guard: nothing in this file imports CarPlay.framework. The
// scene delegate (which does import CarPlay) is only instantiated by
// UIKit when the host app declares the
// `com.apple.developer.carplay-audio` entitlement. On non-entitled
// builds, the bridge is still alive and stores rootId / tabs, but the
// scene-delegate-side methods are never reached.

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Seconds a children request waits for JS before it is answered with the
/// persisted snapshot for that parent id (or an empty list). Matches the
/// Android Auto browse / search timeout.
FOUNDATION_EXPORT NSTimeInterval const RNAudioPlayerCarPlayBrowseTimeout;

/**
 * Event-emitter callback protocol implemented by `TrackPlayer.mm` so the
 * bridge can fire `browse-children-requested` events without importing
 * any RN headers itself.
 */
@protocol RNAudioPlayerCarPlayEventEmitter <NSObject>
- (void)sendCarPlayEvent:(NSString *)name body:(id)body;
@end

/**
 * Opaque handle a scene delegate registers with the bridge. We keep the
 * scene delegate behind `id` (rather than typing it concretely) so this
 * header doesn't have to import CarPlay.framework — that keeps the
 * always-compiled TurboModule free of the entitlement-guarded surface.
 */
@protocol RNAudioPlayerCarPlaySceneHandle <NSObject>
/// Called when JS has registered (or replaced) the browse-tree root id or
/// the tab list. With an unchanged root id and root kind (single list vs
/// tab bar) the scene delegate updates the visible templates in place and
/// keeps the navigation stack; otherwise it rebuilds its root template.
- (void)refreshRootTemplate;
/// Called when JS clears the browse tree. The scene delegate should swap
/// to an empty/inactive list.
- (void)clearRootTemplate;
/// D2b: surface `CPNowPlayingTemplate` on the interface controller
/// stack. Called from the bridge when JS-initiated playback starts (the
/// `RemotePlayId` tap-to-play path in the scene delegate calls the same
/// method directly without going through the bridge). The scene
/// delegate should push the singleton `CPNowPlayingTemplate.sharedTemplate`
/// — but only if it isn't already the topmost template. Idempotent.
- (void)pushNowPlayingTemplate;
@optional
/// JS answered `parentId` after the request had timed out. Show the
/// answer in every list of that id.
- (void)showLateChildren:(NSArray<NSDictionary<NSString *, id> *> *)children
             forParentId:(NSString *)parentId;
@end

@interface RNAudioPlayerCarPlayBridge : NSObject

+ (instancetype)sharedInstance;

/** Set/clear the JS-supplied event emitter. The bridge fires
 *  `browse-children-requested` events through this. */
@property (nonatomic, weak, nullable) id<RNAudioPlayerCarPlayEventEmitter> eventEmitter;

/** The scene delegate registers itself here when CarPlay connects. */
@property (nonatomic, weak, nullable) id<RNAudioPlayerCarPlaySceneHandle> sceneHandle;

/** Browse-tree root id, set via `TrackPlayer.setBrowseTree(rootId, ...)`.
 *  Nil when no tree is registered. Persisted in NSUserDefaults and restored
 *  when the singleton is created, so a CarPlay-only cold launch shows the
 *  last configuration before JS runs. */
@property (nonatomic, copy, readonly, nullable) NSString *rootId;

/** Tab descriptors for the CarPlay tab bar. Empty array (the default)
 *  means use the single-list root template. Each dict has `id`,
 *  `title`, optional `iconAsset`, optional `searchTemplate` (BOOL, D2b)
 *  keys. Persisted and restored like `rootId`. */
@property (nonatomic, copy, readonly) NSArray<NSDictionary<NSString *, id> *> *tabs;

/// Store the root id (called from `TrackPlayer.setBrowseTree`).
- (void)setRootId:(nullable NSString *)rootId;

/// Store the tab list (called from `TrackPlayer.setCarPlayTabs`).
- (void)setTabs:(NSArray<NSDictionary<NSString *, id> *> *)tabs;

/// Forget rootId and tabs (called from `TrackPlayer.clearBrowseTree`).
/// Also deletes the persisted configuration and children snapshot.
- (void)clearBrowseState;

/// `{ hasPersistedTree: BOOL, rootId?: NSString }` for
/// `TrackPlayer.getBrowseTreeInfo()`. Cheap: reads in-memory state that
/// mirrors NSUserDefaults.
- (NSDictionary<NSString *, id> *)browseTreeInfo;

/**
 * Request children for a given parent id. Allocates a request id,
 * stores the completion, fires the JS event, and waits for the JS layer
 * to call `-provideChildren:requestId:`. The completion is invoked on
 * the main queue with an array of NSDictionary in the wire shape from
 * `browseNodeToWire` in `src/trackPlayer.ts`.
 *
 * If no event emitter is registered (RN bridge not up yet, or the
 * library isn't actually running), or JS has not registered its resolver
 * in this launch yet and a snapshot exists, the completion is invoked
 * with the persisted snapshot for `parentId` (or an empty array) on the
 * next runloop tick. Otherwise JS gets `RNAudioPlayerCarPlayBrowseTimeout`
 * seconds to answer before the same fallback is used. Every answer from
 * JS (except searches) refreshes the bounded snapshot in the Caches
 * directory.
 */
- (void)requestChildrenForParentId:(NSString *)parentId
                        completion:(void (^)(NSArray<NSDictionary<NSString *, id> *> *children))completion;

/// Called from the TurboModule's `provideBrowseChildren` bridge method.
/// Resolves the matching in-flight request, if any. Replies for unknown
/// or already-answered request ids are ignored (a reply that arrived
/// after the timeout only refreshes the snapshot).
/// The last answer kept for `parentId`: rows, or an `empty` message. Nil
/// when there is none.
- (nullable NSArray<NSDictionary<NSString *, id> *> *)snapshotForParentId:(NSString *)parentId;

- (void)provideChildren:(NSArray<NSDictionary<NSString *, id> *> *)children
              requestId:(NSInteger)requestId;

/// D2b: called from `TrackPlayer.mm` when JS-initiated playback begins
/// (i.e. `RCT_EXPORT_METHOD(play:...)`). Forwards to the scene
/// delegate's `pushNowPlayingTemplate`. If no scene delegate is
/// connected, this is a no-op — the next CarPlay connection will rebuild
/// templates from scratch.
- (void)notifyPlaybackStarted;

/// The message carried by an answer, or nil when the answer is a list of
/// nodes. JS sends a `BrowseMessage` as one element with a `message` key:
/// `{ kind: "empty" | "unavailable", title, subtitle? }`.
+ (nullable NSDictionary<NSString *, id> *)messageInAnswer:(NSArray *)answer;

/// Called by the scene delegate from
/// `templateApplicationScene:didConnectInterfaceController:`. Emits
/// `browse-refresh-requested` (`{ platform: "ios" }`) so JS can refresh
/// its browse content. Fires at most once per interface-controller
/// connection; `notifyCarPlayDisconnected` re-arms it. Dropped silently
/// when no event emitter is registered (JS not running yet).
- (void)notifyCarPlayConnected;

/// Called by the scene delegate when the interface controller
/// disconnects. Re-arms `notifyCarPlayConnected`.
- (void)notifyCarPlayDisconnected;

@end

NS_ASSUME_NONNULL_END
