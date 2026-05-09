// Modified 2026-05-08 for react-native-audio-player: add Cast TurboModule methods (C2),
// presentAirPlayPicker spec method (B2), browse-tree TurboModule methods
// (setBrowseTree / clearBrowseTree / provideBrowseChildren) for Android Auto / CarPlay (D1a),
// and setCarPlayTabs for the CarPlay tab-bar root template (D2a).
// Modified 2026-05-09 for react-native-audio-player: convert `getPlayWhenReady` and
// `getActiveTrackIndex` to synchronous TurboModule methods (A.1.a).
import { type TurboModule, TurboModuleRegistry } from 'react-native';
// `UnsafeObject` lives at this codegen-specific path in RN 0.81; the top-level
// react-native module doesn't re-export it. Linting allows deep imports
// in codegen spec files.
// eslint-disable-next-line @react-native/no-deep-imports
import { type UnsafeObject } from 'react-native/Libraries/Types/CodegenTypes';

export interface Spec extends TurboModule {
  // init and config
  setupPlayer(options: UnsafeObject): Promise<void>;
  updateOptions(options: UnsafeObject): Promise<void>;

  // player api
  load(track: UnsafeObject): Promise<number | void>;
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
  setVolume(level: number): Promise<void>;
  getVolume(): Promise<number>;
  setRate(rate: number): Promise<void>;
  getRate(): Promise<number>;
  getProgress(): Promise<UnsafeObject>;
  getPlaybackState(): Promise<UnsafeObject>;
  retry(): Promise<void>;

  // playlist management
  add(
    tracks: UnsafeObject[],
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
    metadata: UnsafeObject
  ): Promise<void>;
  updateNowPlayingMetadata(metadata: UnsafeObject): Promise<void>;
  setQueue(tracks: UnsafeObject[]): Promise<void>;
  getQueue(): Promise<UnsafeObject[]>;
  setRepeatMode(mode: number): Promise<number>;
  getRepeatMode(): Promise<number>;
  getTrack(index: number): Promise<UnsafeObject | undefined>;
  // Synchronous TurboModule getter (A.1.a). On iOS the value is read from
  // `player.currentIndex` (a Swift property). On Android it is read from a
  // volatile mirror on `MusicModule` updated by the existing
  // `playback-active-track-changed` broadcast — see MusicModule.kt. Returns
  // `null` when there is no active track.
  getActiveTrackIndex(): number | null;
  getActiveTrack(): Promise<UnsafeObject | undefined>;

  // event listeners
  addListener(eventName: string): void;
  removeListeners(count: number): void;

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
  setSleepTimer(mode: UnsafeObject | null): Promise<void>;
  getSleepTimer(): Promise<UnsafeObject>;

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
  // (string) key is ever sent to native.
  configureAudioCache(config: UnsafeObject | null): Promise<void>;
  prefetch(url: string): Promise<void>;
  evictFromCache(url: string): Promise<void>;
  clearCache(): Promise<void>;
  getCacheStats(): Promise<UnsafeObject>;

  // ios methods
  presentAirPlayPicker(): Promise<void>;

  // cast (Chromecast / Google Cast) — cross-platform shape, Android-only impl
  // until C3 lands. iOS and web report `'no-devices'` and reject connect /
  // disconnect with a clear message.
  castGetState(): Promise<string>;
  castGetDevices(): Promise<UnsafeObject[]>;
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
  setBrowseTree(rootId: string): Promise<void>;
  clearBrowseTree(): Promise<void>;
  provideBrowseChildren(requestId: number, children: UnsafeObject[]): void;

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
  setCarPlayTabs(tabs: UnsafeObject[]): Promise<void>;
}

const module = TurboModuleRegistry.getEnforcing<Spec>('TrackPlayer');
export const Constants = module?.getConstants();
export default module;
