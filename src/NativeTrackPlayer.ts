// Modified 2026-05-08 through 2026-05-22 for react-native-tapedeck.
// Apache-2.0 §4(c) notice. Additions vs. the upstream fork point:
//   - Cast TurboModule methods + browse-tree IPC + setCarPlayTabs.
//   - presentAirPlayPicker spec method.
//   - Synchronous TurboModule getters for getPlayWhenReady,
//     getActiveTrackIndex, getProgress, getQueue, isPlaying. On
//     Android the values come from volatile mirrors maintained by
//     MusicModule; on iOS they read QueuedAudioPlayer Swift properties
//     with dispatch_sync on the TrackPlayer method queue.
//   - Typed re-export of `EventPayloadByEvent` alongside the codegen
//     Spec interface so JS callers get fully-typed event payloads
//     without going through NativeEventEmitter.
import {
  type CodegenTypes,
  type TurboModule,
  TurboModuleRegistry,
} from 'react-native';

export interface Spec extends TurboModule {
  // init and config
  setupPlayer(options: CodegenTypes.UnsafeObject): Promise<void>;
  updateOptions(options: CodegenTypes.UnsafeObject): Promise<void>;

  // player api
  load(track: CodegenTypes.UnsafeObject): Promise<number | void>;
  reset(): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  setPlayWhenReady(playWhenReady: boolean): Promise<boolean>;
  // Synchronous TurboModule getter (A.1.a). On iOS the value is read from
  // `player.playWhenReady` (a Swift property). On Android it is read from a
  // volatile mirror on `MusicModule` updated by the existing
  // `playback-play-when-ready-changed` broadcast — see MusicModule.kt.
  getPlayWhenReady(): boolean;
  seekTo(position: number): Promise<void>;
  seekBy(offset: number): Promise<void>;
  /**
   * Snap the active item to the live edge. No-op when the active item
   * isn't a live stream, or when there is no active item. Does not
   * change whether playback is running.
   */
  seekToLiveEdge(): Promise<void>;
  setVolume(level: number): Promise<void>;
  getVolume(): Promise<number>;
  setRate(rate: number): Promise<void>;
  getRate(): Promise<number>;
  /**
   * Synchronous TurboModule getter. Reads `{position, buffered, duration}`
   * in seconds from in-memory mirrors — Android mirrors are updated on
   * every player state change and on a low-frequency main-thread tick
   * while playing; iOS reads straight off `player.currentTime` /
   * `player.duration` / `player.bufferedPosition`. Throws via the host
   * exception machinery if the player has not been initialised.
   */
  getProgress(): CodegenTypes.UnsafeObject;
  getPlaybackState(): Promise<CodegenTypes.UnsafeObject>;
  /**
   * Synchronous TurboModule getter. Returns `true` iff the playback
   * state is currently `Playing`. Equivalent to checking the state
   * mirror used by `usePlaybackState` without making an async hop.
   */
  isPlaying(): boolean;
  retry(): Promise<void>;

  // playlist management
  add(
    tracks: CodegenTypes.UnsafeObject[],
    insertBeforeIndex?: number
  ): Promise<number | void>;
  move(fromIndex: number, toIndex: number): Promise<void>;
  remove(indexes: number[]): Promise<void>;
  removeUpcomingTracks(): Promise<void>;
  skip(index: number, initialPosition?: number): Promise<void>;
  skipToNext(initialPosition?: number): Promise<void>;
  skipToPrevious(initialPosition?: number): Promise<void>;
  updateMetadataForTrack(
    trackIndex: number,
    metadata: CodegenTypes.UnsafeObject
  ): Promise<void>;
  updateNowPlayingMetadata(metadata: CodegenTypes.UnsafeObject): Promise<void>;
  setQueue(tracks: CodegenTypes.UnsafeObject[]): Promise<void>;
  /**
   * Synchronous TurboModule getter. Returns a snapshot of the current
   * queue (serialised Track dictionaries). On Android the snapshot is
   * maintained by MusicModule from the existing add / remove / move /
   * setQueue / audio-item-transition paths; on iOS it reads
   * `player.items` on the TrackPlayer method queue, after every call JS
   * already made. Throws if the player has not been initialised.
   */
  getQueue(): CodegenTypes.UnsafeObject[];
  setRepeatMode(mode: number): Promise<number>;
  getRepeatMode(): Promise<number>;
  getTrack(index: number): Promise<CodegenTypes.UnsafeObject | undefined>;
  // Synchronous TurboModule getter (A.1.a). On iOS the value is read from
  // `player.currentIndex` (a Swift property). On Android it is read from a
  // volatile mirror on `MusicModule` updated by the existing
  // `playback-active-track-changed` broadcast — see MusicModule.kt. Returns
  // `null` when there is no active track.
  getActiveTrackIndex(): number | null;
  getActiveTrack(): Promise<CodegenTypes.UnsafeObject | undefined>;

  // event listeners
  addListener(eventName: string): void;
  removeListeners(count: number): void;
  // The `remote-*` event names that have at least one JS listener, sent
  // whenever that set changes. Native runs its own action for a remote
  // command whose event is not in the set.
  setHandledRemoteEvents(eventNames: string[]): void;
  // `true` each time the promise of an async listener becomes pending,
  // `false` when the last one settles. Each `true` keeps the app awake
  // for up to 5 seconds from that call.
  setListenerPending(pending: boolean): void;

  // constants
  getConstants: () => {
    // Capabilities
    CAPABILITY_PLAY: number;
    CAPABILITY_PLAY_FROM_ID: number;
    CAPABILITY_PLAY_FROM_SEARCH: number;
    CAPABILITY_PAUSE: number;
    CAPABILITY_STOP: number;
    CAPABILITY_SEEK_TO: number;
    CAPABILITY_SKIP: number;
    CAPABILITY_SKIP_TO_NEXT: number;
    CAPABILITY_SKIP_TO_PREVIOUS: number;
    CAPABILITY_SET_RATING: number;
    CAPABILITY_JUMP_FORWARD: number;
    CAPABILITY_JUMP_BACKWARD: number;

    // States
    STATE_NONE: string;
    STATE_READY: string;
    STATE_PLAYING: string;
    STATE_PAUSED: string;
    STATE_STOPPED: string;
    STATE_BUFFERING: string;
    STATE_LOADING: string;

    // Rating Types
    RATING_HEART: number;
    RATING_THUMBS_UP_DOWN: number;
    RATING_3_STARS: number;
    RATING_4_STARS: number;
    RATING_5_STARS: number;
    RATING_PERCENTAGE: number;

    // Repeat Modes
    REPEAT_OFF: number;
    REPEAT_TRACK: number;
    REPEAT_QUEUE: number;

    // Pitch Algorithms - iOS
    PITCH_ALGORITHM_LINEAR: number;
    PITCH_ALGORITHM_MUSIC: number;
    PITCH_ALGORITHM_VOICE: number;
  };

  // sleep timer
  setSleepTimer(mode: CodegenTypes.UnsafeObject | null): Promise<void>;
  getSleepTimer(): Promise<CodegenTypes.UnsafeObject>;

  // preload api
  preloadNext(count: number): Promise<void>;
  cancelPreload(): Promise<void>;

  // android methods
  acquireWakeLock(): Promise<void>;
  abandonWakeLock(): Promise<void>;
  validateOnStartCommandIntent(): Promise<boolean>;

  // audio cache
  // Note: TurboModule cannot serialize JS functions across the bridge, so
  // `cacheKeyTransform` from `AudioCacheConfig` is applied JS-side in
  // `trackPlayer.ts` before any of these calls. Only the transformed
  // (string) key is ever sent to native. `prefetch` takes both: native
  // downloads from `url` and stores the bytes under `cacheKey`.
  configureAudioCache(config: CodegenTypes.UnsafeObject | null): Promise<void>;
  prefetch(url: string, cacheKey: string): Promise<void>;
  evictFromCache(url: string): Promise<void>;
  clearCache(): Promise<void>;
  getCacheStats(): Promise<CodegenTypes.UnsafeObject>;

  // progress sync — kill-safe per-track position cache.
  //
  // The HTTP scheduler that drives the POSTs lives in JS
  // (`src/progressSync.ts`) — it has the configured endpoint, headers,
  // and retry policy. Native only owns the persistent key-value cache
  // (UserDefaults on iOS, SharedPreferences on Android) so a hard kill
  // mid-track doesn't lose the last-known position. Callers should
  // treat `getPersistedProgress` as best-effort: the value may be a
  // few seconds behind the actual playhead at the moment of crash.
  progressSyncPersist(
    trackId: string,
    positionSec: number,
    durationSec: number
  ): Promise<void>;
  progressSyncGetPersisted(
    trackId: string
  ): Promise<CodegenTypes.UnsafeObject | null>;
  progressSyncClearPersisted(trackId: string | null): Promise<void>;

  // ios methods
  presentAirPlayPicker(): Promise<void>;

  // audio route — currently active output devices. Sync getter reads
  // from a mirror updated by the native route-change subscription so
  // initial UI renders don't need to wait for an async hop. The async
  // variant re-queries the system (Android sometimes needs this on
  // older API levels) and additionally returns input ports for VoIP
  // and recording use cases.
  getAudioRoute(): CodegenTypes.UnsafeObject[];
  getAudioRouteAsync(): Promise<CodegenTypes.UnsafeObject>;

  // cast (Chromecast / Google Cast) — cross-platform shape, Android-only impl
  // until C3 lands. iOS and web report `'no-devices'` and reject connect /
  // disconnect with a clear message.
  castGetState(): Promise<string>;
  castGetDevices(): Promise<CodegenTypes.UnsafeObject[]>;
  castConnect(deviceId: string): Promise<void>;
  castDisconnect(): Promise<void>;

  // browse-tree (Android Auto in D1a, iOS CarPlay in D2)
  //
  // The resolver function lives in JS — it cannot be serialized across the
  // bridge. So the IPC pattern is:
  //   1. JS calls `setBrowseTree(rootId)` to register the root id with native.
  //   2. When the dashboard expands a node, native fires the
  //      `BrowseChildrenRequested` event with `{ parentId, requestId }`.
  //   3. The wrapper in `trackPlayer.ts` invokes the resolver and replies
  //      via `provideBrowseChildren(requestId, children)`.
  //   4. Native correlates the reply and `result.sendResult(...)`s on the
  //      MediaBrowserService callback.
  // `{ browsable?: 'list' | 'grid'; playable?: 'list' | 'grid' }` for the
  // root's children, or `{}` for the car's default. Called before
  // `setBrowseTree`, which persists it with the root id. Android Auto only.
  setBrowseRootChildrenStyle(style: CodegenTypes.UnsafeObject): void;
  setBrowseTree(rootId: string): Promise<void>;
  clearBrowseTree(): Promise<void>;
  provideBrowseChildren(
    requestId: number,
    children: CodegenTypes.UnsafeObject[]
  ): void;
  // `{ hasPersistedTree: boolean; rootId?: string; publishCount?: number }`
  // from native storage.
  getBrowseTreeInfo(): Promise<CodegenTypes.UnsafeObject>;

  // CarPlay tab bar (D2a — iOS only).
  //
  // Switches the CarPlay root template between a single `CPListTemplate`
  // (when called with `[]` or never called) and a `CPTabBarTemplate`
  // populated with one nested list per tab. The tab `id` is fed back into
  // the same `BrowseResolver` registered via `setBrowseTree` to populate
  // each tab's items lazily.
  //
  // Android rejects with `'Not supported'`. The library code path on
  // non-iOS platforms is a stored no-op so apps can call it
  // unconditionally without platform branching.
  setCarPlayTabs(tabs: CodegenTypes.UnsafeObject[]): Promise<void>;
}

const module = TurboModuleRegistry.getEnforcing<Spec>('TrackPlayer');
export const Constants = module?.getConstants();
export default module;

// Re-export the canonical event-payload schema next to the Spec so JS-side
// consumers (notably `addEventListener` in `trackPlayer.ts`) can resolve a
// payload type from an Event name without an explicit cast (A.1.c). The map
// itself lives in `src/interfaces/events/EventPayloadByEvent.ts` to avoid
// duplication.
export type { EventPayloadByEvent } from './interfaces/events/EventPayloadByEvent';

/**
 * Typed listener signature for a given native event. Resolves to a no-arg
 * handler when the event has no payload (`never` in `EventPayloadByEvent`).
 *
 * Exposed so the JS-side `addEventListener` wrapper and any advanced consumers
 * that subscribe through `DeviceEventEmitter` directly (rare — public API is
 * `addEventListener`) get the same typing. (A.1.c)
 */
export type TypedEventListener<
  T extends
    keyof import('./interfaces/events/EventPayloadByEvent').EventPayloadByEvent,
> =
  import('./interfaces/events/EventPayloadByEvent').EventPayloadByEvent[T] extends never
    ? () => void
    : (
        event: import('./interfaces/events/EventPayloadByEvent').EventPayloadByEvent[T]
      ) => void;
