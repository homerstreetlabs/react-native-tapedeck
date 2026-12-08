// Modified 2026-05-08 through 2026-05-22 for react-native-audio-player.
// Apache-2.0 §4(c) notice. Significant additions vs. the upstream
// fork point (commit 602d5459, Apache-2.0):
//   - sleep timer (setSleepTimer / getSleepTimer)
//   - Cast (Chromecast) API surface
//   - presentAirPlayPicker
//   - browse-tree IPC for Android Auto + CarPlay (setBrowseTree,
//     setCarPlayTabs, BrowseChildrenRequested) including search
//   - audio cache with cacheKeyTransform threaded through to native
//   - sync getters (getPlayWhenReady, getActiveTrackIndex, getProgress,
//     getQueue, isPlaying) — return through JSI instead of Promise
//   - DeviceEventEmitter-backed addEventListener (bridgeless-clean)
//   - stream-driven metadata merge + MediaMetadataChanged event
//   - progress-sync re-exports
import { AppRegistry, DeviceEventEmitter, Platform } from 'react-native';
import type { EmitterSubscription } from 'react-native';

import { Event, RepeatMode } from './constants';
import { BROWSE_SEARCH_PARENT_ID_PREFIX } from './interfaces/Browse';
import type {
  AddTrack,
  AudioCacheConfig,
  AudioOutputPort,
  BrowseChildrenStyle,
  BrowseMessage,
  BrowseNode,
  BrowseResolver,
  BrowseTreeInfo,
  BrowseTreeOptions,
  CacheStats,
  CarPlayTab,
  CastDevice,
  CastState,
  PlayerEventListener,
  NowPlayingMetadata,
  PlaybackState,
  PlayerOptions,
  Progress,
  ServiceHandler,
  SleepTimerMode,
  SleepTimerStatus,
  Track,
  TrackMetadataBase,
  UpdateOptions,
} from './interfaces';
import {
  validateSleepTimerMode,
  serializeSleepTimerMode,
  parseSleepTimerStatus,
} from './sleepTimer';
import TrackPlayer from './NativeTrackPlayer';
import resolveAssetSource from './resolveAssetSource';

// Re-export the Progress Sync public API so it lands on the default
// `TrackPlayer.*` namespace alongside the rest of the player API.
export {
  clearLastKnownPosition,
  configureProgressSync,
  flushProgressSync,
  getLastKnownPosition,
} from './progressSync';

const isAndroid = Platform.OS === 'android';

/**
 * Tracks whether the TurboModule's ref-count `addListener` /
 * `removeListeners` hooks should be invoked. `NativeEventEmitter` did this
 * implicitly; doing it manually keeps the contract the native module expects
 * without resurrecting the legacy bridge wrapper. Some test-mock environments
 * stub the module without these methods — guard accordingly.
 */
const supportsListenerRefCount =
  typeof TrackPlayer?.addListener === 'function' &&
  typeof TrackPlayer?.removeListeners === 'function';

/**
 * Subscribes `listener` to the named native event via `DeviceEventEmitter`
 * (the bridgeless-clean primitive that backs both legacy `NativeEventEmitter`
 * and codegen-typed `EventEmitter<T>` declarations) and returns an
 * `EmitterSubscription`-shaped handle whose `.remove()` also decrements the
 * native side's listener count. Internal — `addEventListener` is the public
 * surface.
 */
function subscribeNative(
  eventName: string,
  listener: (...args: unknown[]) => unknown
): EmitterSubscription {
  if (supportsListenerRefCount) {
    TrackPlayer.addListener(eventName);
  }
  countRemoteListener(eventName, 1);
  const sub = DeviceEventEmitter.addListener(eventName, (...args: unknown[]) =>
    catchListenerRejection(eventName, listener(...args))
  ) as EmitterSubscription;
  // Wrap `.remove` so we also decrement the native ref count exactly once,
  // matching `NativeEventEmitter`'s historical behavior. `remove()` may be
  // called multiple times safely (idempotent at the DeviceEventEmitter layer);
  // we mirror that by guarding the ref-count decrement.
  const originalRemove = sub.remove.bind(sub);
  let removed = false;
  sub.remove = () => {
    if (removed) return;
    removed = true;
    try {
      originalRemove();
    } finally {
      if (supportsListenerRefCount) {
        TrackPlayer.removeListeners(1);
      }
      countRemoteListener(eventName, -1);
    }
  };
  return sub;
}

const remoteListenerCounts = new Map<string, number>();

/**
 * Tells native which `remote-*` events JS handles. A lock-screen, headset
 * or car command whose event has no JS listener is carried out by native,
 * so it still works before JS has started and in an app that registers no
 * handler for it.
 */
function countRemoteListener(eventName: string, change: 1 | -1) {
  if (!eventName.startsWith('remote-')) return;
  const before = remoteListenerCounts.get(eventName) ?? 0;
  const after = before + change;
  if (after > 0) remoteListenerCounts.set(eventName, after);
  else remoteListenerCounts.delete(eventName);
  if (before > 0 === after > 0) return;
  reportHandledRemoteEvents();
}

function reportHandledRemoteEvents() {
  TrackPlayer?.setHandledRemoteEvents?.([...remoteListenerCounts.keys()]);
}

let pendingListenerCount = 0;

/**
 * Native limits each keep-awake to 5 seconds, so every new pending promise
 * asks again. One listener that never settles would otherwise leave later
 * listeners without it.
 */
function countPendingListener(change: 1 | -1) {
  pendingListenerCount += change;
  if (change > 0) TrackPlayer?.setListenerPending?.(true);
  else if (pendingListenerCount === 0) TrackPlayer?.setListenerPending?.(false);
}

/**
 * Listeners may be async. `DeviceEventEmitter` ignores what a listener
 * returns, so a rejected promise would otherwise surface as an unhandled
 * rejection with no hint of which event's listener threw. While a
 * listener's promise is pending native keeps the app awake, for up to 5
 * seconds, so a handler that awaits before it calls `play()` still runs
 * with the screen off.
 */
function catchListenerRejection(eventName: string, result: unknown) {
  if (
    result !== null &&
    typeof result === 'object' &&
    typeof (result as PromiseLike<unknown>).then === 'function'
  ) {
    countPendingListener(1);
    (result as PromiseLike<unknown>).then(
      () => countPendingListener(-1),
      (error: unknown) => {
        countPendingListener(-1);
        if (__DEV__) {
          console.warn(
            `A TrackPlayer listener for '${eventName}' rejected:`,
            error
          );
        }
      }
    );
  }
}

// MARK: - Helpers

function resolveImportedAssetOrPath(pathOrAsset: string | number | undefined) {
  return pathOrAsset === undefined
    ? undefined
    : typeof pathOrAsset === 'string'
      ? pathOrAsset
      : resolveImportedAsset(pathOrAsset);
}

function resolveImportedAsset(id?: number) {
  return id
    ? ((resolveAssetSource(id) as { uri: string } | null) ?? undefined)
    : undefined;
}

function resolveTrackAssets(track: AddTrack) {
  const resolvedUrl = resolveImportedAssetOrPath(track.url);
  // C1 follow-up: when the host app has configured a `cacheKeyTransform`,
  // compute the stable cache key at `add()`/`load()` time and ship it
  // alongside the URL. Native uses this to key cache entries — see
  // `Track.cacheKey` in iOS and the cache key handling in
  // `MediaFactory` on Android. This implements Option B from
  // `docs/design/audio-cache.md` § 3, so prefetch keys and playback
  // keys agree under signed-URL rotation. When no transform is
  // configured, the field is omitted and native falls back to the
  // URL string as the key (unchanged behaviour).
  let cacheKey: string | undefined;
  if (
    activeCacheKeyTransform &&
    typeof resolvedUrl === 'string' &&
    resolvedUrl.toLowerCase().startsWith('http')
  ) {
    try {
      cacheKey = resolveCacheKey(resolvedUrl);
    } catch {
      // If the transform throws (e.g. returns an empty string),
      // ship the track without a cacheKey rather than failing
      // playback. Prefetch with the same URL would surface the
      // same error explicitly to the caller.
      cacheKey = undefined;
    }
  }
  return {
    ...track,
    url: resolvedUrl,
    artwork: resolveImportedAssetOrPath(track.artwork),
    ...(cacheKey !== undefined ? { cacheKey } : {}),
  };
}

// MARK: - General API

let setupPromise: Promise<void> | undefined;

/**
 * Initializes the player with the specified options.
 *
 * A repeat call, including one made while setup is still running, resolves
 * when the first setup does and ignores its options. In development it also
 * logs a warning.
 *
 * @param options The options to initialize the player with.
 */
export async function setupPlayer(options: PlayerOptions = {}): Promise<void> {
  if (setupPromise) {
    if (__DEV__) {
      console.warn(
        'TrackPlayer.setupPlayer() was called again. The player is already set up, so these options are ignored.'
      );
    }
    return setupPromise;
  }
  setupPromise = TrackPlayer.setupPlayer(options).catch((error: unknown) => {
    setupPromise = undefined;
    throw error;
  });
  return setupPromise;
}

/**
 * Register the playback service. The service will run as long as the player runs.
 */
export function registerPlaybackService(factory: () => ServiceHandler) {
  if (isAndroid) {
    // Native holds a remote command that arrives before the service has
    // registered its listeners. An app that registers none never reports
    // a change, so say where things stand once the service has run.
    AppRegistry.registerHeadlessTask('TrackPlayer', () => async () => {
      try {
        await factory()();
      } finally {
        reportHandledRemoteEvents();
      }
    });
  } else if (Platform.OS === 'web') {
    factory()();
  } else {
    // Initializes and runs the service in the next tick
    setImmediate(factory());
  }
}

/**
 * Subscribe to a native player event with a fully-typed payload.
 *
 * The returned subscription has an `EmitterSubscription`-shaped `.remove()`
 * for back-compat with prior versions; calling it detaches the listener and
 * decrements the native module's listener ref count.
 *
 * Behind the scenes this routes through `DeviceEventEmitter` rather than
 * `NativeEventEmitter` (A.1.c) — the public signature is unchanged. The
 * payload type is resolved from `EventPayloadByEvent` so call sites get
 * compile-time type-checking on `event.<field>` without an explicit cast.
 */
export function addEventListener<T extends Event>(
  event: T,
  listener: PlayerEventListener<T>
): EmitterSubscription {
  return subscribeNative(event, listener as (...args: unknown[]) => unknown);
}

// MARK: - Queue API

/**
 * Adds one or more tracks to the queue.
 *
 * @param tracks The tracks to add to the queue.
 * @param insertBeforeIndex (Optional) The index to insert the tracks before.
 * By default the tracks will be added to the end of the queue.
 */
export async function add(
  tracks: AddTrack[],
  insertBeforeIndex?: number
): Promise<number | void>;
/**
 * Adds a track to the queue.
 *
 * @param track The track to add to the queue.
 * @param insertBeforeIndex (Optional) The index to insert the track before.
 * By default the track will be added to the end of the queue.
 */
export async function add(
  track: AddTrack,
  insertBeforeIndex?: number
): Promise<number | void>;
export async function add(
  tracks: AddTrack | AddTrack[],
  insertBeforeIndex = -1
): Promise<number | void> {
  const addTracks = Array.isArray(tracks) ? tracks : [tracks];
  return addTracks.length < 1
    ? undefined
    : TrackPlayer.add(addTracks.map(resolveTrackAssets), insertBeforeIndex);
}

/**
 * Replaces the current track or loads the track as the first in the queue.
 *
 * @param track The track to load.
 */
export async function load(track: AddTrack): Promise<number | void> {
  return TrackPlayer.load(resolveTrackAssets(track));
}

/**
 * Move a track within the queue.
 *
 * @param fromIndex The index of the track to be moved.
 * @param toIndex The index to move the track to. If the index is larger than
 * the size of the queue, then the track is moved to the end of the queue.
 */
export async function move(fromIndex: number, toIndex: number): Promise<void> {
  return TrackPlayer.move(fromIndex, toIndex);
}

/**
 * Removes multiple tracks from the queue by their indexes.
 *
 * If the current track is removed, the next track will activated. If the
 * current track was the last track in the queue, the first track will be
 * activated.
 *
 * @param indexes The indexes of the tracks to be removed.
 */
export async function remove(indexes: number[]): Promise<void>;
/**
 * Removes a track from the queue by its index.
 *
 * If the current track is removed, the next track will activated. If the
 * current track was the last track in the queue, the first track will be
 * activated.
 *
 * @param index The index of the track to be removed.
 */
export async function remove(index: number): Promise<void>;
export async function remove(indexOrIndexes: number | number[]): Promise<void> {
  return TrackPlayer.remove(
    Array.isArray(indexOrIndexes) ? indexOrIndexes : [indexOrIndexes]
  );
}

/**
 * Clears any upcoming tracks from the queue.
 */
export async function removeUpcomingTracks(): Promise<void> {
  return TrackPlayer.removeUpcomingTracks();
}

/**
 * Skips to a track in the queue.
 *
 * @param index The index of the track to skip to.
 * @param initialPosition (Optional) The initial position to seek to in seconds.
 */
export async function skip(index: number, initialPosition = -1): Promise<void> {
  return TrackPlayer.skip(index, initialPosition);
}

/**
 * Skips to the next track in the queue.
 *
 * @param initialPosition (Optional) The initial position to seek to in seconds.
 */
export async function skipToNext(initialPosition = -1): Promise<void> {
  return TrackPlayer.skipToNext(initialPosition);
}

/**
 * Skips to the previous track in the queue.
 *
 * @param initialPosition (Optional) The initial position to seek to in seconds.
 */
export async function skipToPrevious(initialPosition = -1): Promise<void> {
  return TrackPlayer.skipToPrevious(initialPosition);
}

// MARK: - Control Center / Notifications API

/**
 * Updates the configuration for the components.
 *
 * @param options The options to update.
 */
export async function updateOptions(
  options: UpdateOptions = {}
): Promise<void> {
  return TrackPlayer.updateOptions({
    ...options,
    android: {
      ...options.android,
    },
  });
}

/**
 * Updates the metadata of a track in the queue. If the current track is updated,
 * the notification and the Now Playing Center will be updated accordingly.
 *
 * @param trackIndex The index of the track whose metadata will be updated.
 * @param metadata The metadata to update.
 */
export async function updateMetadataForTrack(
  trackIndex: number,
  metadata: TrackMetadataBase
): Promise<void> {
  return TrackPlayer.updateMetadataForTrack(trackIndex, {
    ...metadata,
    artwork: resolveImportedAssetOrPath(metadata.artwork),
  });
}

/**
 * Push a one-off metadata update to the system Now-Playing surfaces
 * (Android notification, iOS Now Playing / Control Center / lock
 * screen, CarPlay) **without** mutating the queued Track object.
 *
 * Use this for ephemeral display tweaks — a "buffering…" subtitle, a
 * chapter title that's only meaningful while it plays, a station ID
 * for a live radio feed. The next time the player re-derives Now
 * Playing from the active track (track change, app foreground, etc.)
 * these overrides are dropped.
 *
 * For a *persistent* edit to the active queue item — one that survives
 * track-relookups and is observable via `getActiveTrack()` /
 * `useActiveTrack()` — use {@link updateMetadataForTrack} with the
 * current index instead.
 *
 * @see updateMetadataForTrack
 */
export function updateNowPlayingMetadata(
  metadata: NowPlayingMetadata
): Promise<void> {
  return TrackPlayer.updateNowPlayingMetadata({
    ...metadata,
    artwork: resolveImportedAssetOrPath(metadata.artwork),
  });
}

// MARK: - Player API

/**
 * Resets the player stopping the current track and clearing the queue.
 */
export async function reset(): Promise<void> {
  return TrackPlayer.reset();
}

/**
 * Plays or resumes the current track.
 */
export async function play(): Promise<void> {
  return TrackPlayer.play();
}

/**
 * Pauses the current track.
 */
export async function pause(): Promise<void> {
  return TrackPlayer.pause();
}

/**
 * Stops the current track.
 */
export async function stop(): Promise<void> {
  return TrackPlayer.stop();
}

/**
 * Sets whether the player will play automatically when it is ready to do so.
 *
 * `setPlayWhenReady(false)` has the same effect on playback as `pause()` on
 * iOS, Android and web.
 *
 * `setPlayWhenReady(true)` has the same effect on playback as `play()` on iOS,
 * Android and web. After `stop()`, it restarts the current track the way
 * `play()` does. Two cases differ from `play()`:
 *
 * - On Android while the playback state is `State.Error`,
 *   `setPlayWhenReady(true)` sets the flag and playback does not resume.
 *   `play()` reloads the current track and resumes. On iOS, both calls reload
 *   and resume.
 * - On an empty queue, `play()` does nothing on iOS and web, while
 *   `setPlayWhenReady(true)` still latches `playWhenReady` on iOS and Android,
 *   and web ignores it. On iOS while CarPlay is connected,
 *   `setPlayWhenReady(true)` also shows the CarPlay Now Playing screen with
 *   nothing playing, and `play()` does not. On Android while casting, both
 *   calls go to the receiver, so the next `add()` does not start playing.
 */
export async function setPlayWhenReady(
  playWhenReady: boolean
): Promise<boolean> {
  return TrackPlayer.setPlayWhenReady(playWhenReady);
}

/**
 * Gets whether the player will play automatically when it is ready to do so.
 *
 * Synchronous (A.1.a). The return type changed from `Promise<boolean>` to
 * `boolean` in 0.x — drop `await` at call sites. The underlying TurboModule
 * call now returns directly through JSI on both platforms; on Android the
 * value is read from a volatile mirror that's kept in sync via the existing
 * `playback-play-when-ready-changed` broadcast.
 */
export function getPlayWhenReady(): boolean {
  return TrackPlayer.getPlayWhenReady();
}

/**
 * Seeks to a specified time position in the current track.
 *
 * @param position The position to seek to in seconds.
 */
export async function seekTo(position: number): Promise<void> {
  return TrackPlayer.seekTo(position);
}

/**
 * Seeks by a relative time offset in the current track.
 *
 * @param offset The time offset to seek by in seconds.
 */
export async function seekBy(offset: number): Promise<void> {
  return TrackPlayer.seekBy(offset);
}

/**
 * Snaps the active live stream back to the live edge — i.e. to whatever
 * is on air right now, discarding any buffered audio you'd fallen
 * behind by.
 *
 * Playback state is left alone: calling this while paused keeps you
 * paused (at the live edge), and calling it while playing keeps you
 * playing.
 *
 * No-op when there is no active track, or when the active track isn't
 * marked {@link TrackMetadataBase.isLiveStream}.
 *
 * To catch up automatically on *every* play instead of on demand, set
 * {@link PlayerOptions.liveResumeBehavior} to `'live-edge'`.
 */
export async function seekToLiveEdge(): Promise<void> {
  return TrackPlayer.seekToLiveEdge();
}

/**
 * Sets the volume of the player.
 *
 * @param volume The volume as a number between 0 and 1.
 */
export async function setVolume(level: number): Promise<void> {
  return TrackPlayer.setVolume(level);
}

/**
 * Sets the playback rate.
 *
 * @param rate The playback rate to change to, where 0.5 would be half speed,
 * 1 would be regular speed, 2 would be double speed etc.
 */
export async function setRate(rate: number): Promise<void> {
  return TrackPlayer.setRate(rate);
}

/**
 * Sets the queue.
 *
 * @param tracks The tracks to set as the queue.
 */
export async function setQueue(tracks: AddTrack[]): Promise<void> {
  return TrackPlayer.setQueue(tracks.map(resolveTrackAssets));
}

/**
 * Sets the queue repeat mode.
 *
 * @param repeatMode The repeat mode to set.
 */
export async function setRepeatMode(mode: RepeatMode): Promise<RepeatMode> {
  return TrackPlayer.setRepeatMode(mode);
}

// MARK: - Getters

/**
 * Gets the volume of the player as a number between 0 and 1.
 */
export async function getVolume(): Promise<number> {
  return TrackPlayer.getVolume();
}

/**
 * Gets the playback rate where 0.5 would be half speed, 1 would be
 * regular speed and 2 would be double speed etc.
 */
export async function getRate(): Promise<number> {
  return TrackPlayer.getRate();
}

/**
 * Gets a track object from the queue.
 *
 * @param index The index of the track.
 * @returns The track object or undefined if there isn't a track object at that
 * index.
 */
export async function getTrack(index: number): Promise<Track | undefined> {
  return TrackPlayer.getTrack(index) as unknown as Track;
}

/**
 * Gets the whole queue as an array of {@link Track} objects.
 *
 * Synchronous. The return type changed from `Promise<Track[]>` to
 * `Track[]` — drop `await` at call sites. Returns a snapshot; mutating
 * the returned array does not mutate the underlying queue.
 *
 * Throws if `setupPlayer` has not been called.
 */
export function getQueue(): Track[] {
  return TrackPlayer.getQueue() as unknown as Track[];
}

/**
 * Gets the index of the active track in the queue or undefined if there is no
 * current track.
 *
 * Synchronous (A.1.a). The return type changed from
 * `Promise<number | undefined>` to `number | undefined` in 0.x — drop `await`
 * at call sites. The underlying TurboModule call now returns directly through
 * JSI on both platforms; on Android the value is read from a volatile mirror
 * that's kept in sync via the existing `playback-active-track-changed`
 * broadcast.
 */
export function getActiveTrackIndex(): number | undefined {
  return TrackPlayer.getActiveTrackIndex() ?? undefined;
}

/**
 * Gets the active track or undefined if there is no current track.
 */
export async function getActiveTrack(): Promise<Track | undefined> {
  return ((await TrackPlayer.getActiveTrack()) as Track) ?? undefined;
}

/**
 * Gets information on the progress of the currently active track, including its
 * current playback position in seconds, buffered position in seconds and
 * duration in seconds.
 *
 * Synchronous. The return type changed from `Promise<Progress>` to
 * `Progress` — drop `await` at call sites. The underlying TurboModule
 * call returns directly through JSI: on iOS it reads
 * `player.currentTime` / `player.duration` / `player.bufferedPosition`
 * straight off `QueuedAudioPlayer`; on Android it reads from volatile
 * mirrors that MusicModule updates from the existing player state-change
 * flow plus a low-frequency main-thread position tick while playing
 * (staleness window: ≤ 250 ms).
 *
 * Throws if `setupPlayer` has not been called.
 */
export function getProgress(): Progress {
  return TrackPlayer.getProgress() as Progress;
}

/**
 * Returns `true` iff the player is currently in {@link State.Playing}.
 *
 * Synchronous — useful inside React render paths, gesture handlers, and
 * hot event handlers where the round-trip cost of `getPlaybackState()`
 * would be a problem. The value comes from the same in-memory state
 * mirror that backs `usePlaybackState` / `useIsPlaying`.
 *
 * Throws if `setupPlayer` has not been called.
 */
export function isPlaying(): boolean {
  return TrackPlayer.isPlaying();
}

/**
 * Gets the playback state of the player.
 *
 */
export async function getPlaybackState(): Promise<PlaybackState> {
  return (await TrackPlayer.getPlaybackState()) as PlaybackState;
}

/**
 * Gets the queue repeat mode.
 *
 */
export async function getRepeatMode(): Promise<RepeatMode> {
  return TrackPlayer.getRepeatMode();
}

/**
 * Retries the current item when the playback state is `State.Error`.
 */
export async function retry() {
  return TrackPlayer.retry();
}

// MARK: - Preloading API

/**
 * Hint that the next `count` tracks in the queue should be prepared (network
 * buffered, decoder warmed) before playback reaches them, so transitions are
 * gapless and skip-forward is near-instant.
 *
 * - Defaults to preloading **1** upcoming track.
 * - Idempotent: calling it again with a count whose tracks are already being
 *   preloaded is a no-op for those tracks.
 * - Emits {@link Event.PreloadProgress}, {@link Event.PreloadCompleted}, and
 *   {@link Event.PreloadFailed} per affected track.
 * - Respects the `cellularPreload` player option — see {@link PlayerOptions}.
 *
 * Preload is a *hint*, not a guarantee. Sources with rotating tokens or
 * expired pre-signed URLs may successfully preload but fail at playback.
 *
 * @param count How many upcoming tracks (starting from the next one in queue)
 * to preload. Defaults to `1`.
 */
export async function preloadNext(count: number = 1): Promise<void> {
  // Clamp to non-negative integers; iOS/Android both no-op on 0.
  const sanitized = Math.max(0, Math.floor(count));
  return TrackPlayer.preloadNext(sanitized);
}

/**
 * Cancel any in-progress preload work started by {@link preloadNext}.
 * Already-buffered data is retained and remains available to the player.
 */
export async function cancelPreload(): Promise<void> {
  return TrackPlayer.cancelPreload();
}

// MARK: - Audio Cache API

/**
 * Module-local copy of the active key transform.
 *
 * Held in JS because TurboModule cannot serialize a JS function across the
 * bridge to native. We apply it before each call so native always receives a
 * pre-resolved string key.
 */
let activeCacheKeyTransform: ((url: string) => string) | undefined;

/**
 * Resolves the cache key for a given URL using the currently-active
 * `cacheKeyTransform`, falling back to the URL itself.
 *
 * Exported (named) so tests and adjacent code in the JS layer can apply the
 * same key as native will see when caching playback bytes.
 *
 * @internal
 */
export function resolveCacheKey(url: string): string {
  if (!activeCacheKeyTransform) return url;
  const key = activeCacheKeyTransform(url);
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error(
      'cacheKeyTransform returned a non-string or empty value; falling back is unsafe'
    );
  }
  return key;
}

/**
 * Configure the on-disk audio cache.
 *
 * Pass `null` to disable caching and clear any previously-stored config.
 * The `cacheKeyTransform` (if any) is held in JS — see `AudioCacheConfig`.
 *
 * Calling this while playback is active is supported; the new config takes
 * effect for subsequent loads. Already-cached items are retained unless the
 * new `maxBytes` is smaller, in which case LRU eviction runs on commit.
 */
export async function configureAudioCache(
  config: AudioCacheConfig | null
): Promise<void> {
  if (config === null) {
    activeCacheKeyTransform = undefined;
    return TrackPlayer.configureAudioCache(null);
  }
  activeCacheKeyTransform = config.cacheKeyTransform;
  // Strip the function before crossing the bridge — TurboModules cannot
  // serialize functions and would throw if we left it on the object.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { cacheKeyTransform: _ignored, ...nativeConfig } = config;
  return TrackPlayer.configureAudioCache(nativeConfig);
}

/**
 * Prefetch a URL into the cache without playing it.
 *
 * Native downloads from `url` itself and stores the bytes under the key
 * the active `cacheKeyTransform` (if any) derives from it, so the entry
 * is found again when a track with that URL plays.
 *
 * Rejects (`prefetch_failed`) when nothing could be cached: an HTTP error
 * status, a download that ended early, a response with no `Content-Length`
 * (e.g. a live radio stream), or — on iOS — a response that is a streaming
 * playlist.
 */
export async function prefetch(url: string): Promise<void> {
  return TrackPlayer.prefetch(url, resolveCacheKey(url));
}

/**
 * Remove a single URL from the cache.
 *
 * Same key-transform behaviour as `prefetch`.
 */
export async function evictFromCache(url: string): Promise<void> {
  return TrackPlayer.evictFromCache(resolveCacheKey(url));
}

/**
 * Delete the entire cache directory contents.
 *
 * Resets hit/miss counters to zero. Subsequent `getCacheStats()` calls will
 * observe an empty cache.
 */
export async function clearCache(): Promise<void> {
  return TrackPlayer.clearCache();
}

/**
 * Get a snapshot of cache size, item count, and hit/miss counters.
 *
 * `hits` / `misses` are request-level counters, not byte-level. See
 * `CacheStats` for full semantics.
 */
export async function getCacheStats(): Promise<CacheStats> {
  return (await TrackPlayer.getCacheStats()) as CacheStats;
}

// MARK: - Sleep Timer API

/**
 * Arms (or replaces) the sleep timer. Pass `null` to cancel any active timer.
 *
 * Two modes are supported:
 * - `{ type: 'duration', ms, fadeMs? }` pauses playback after `ms`
 *   milliseconds. If `fadeMs` is provided, an `x²` curve volume fade is
 *   applied to the player's current volume during the last `fadeMs`
 *   milliseconds before pause.
 * - `{ type: 'endOfTrack', tracksRemaining?, fadeMs? }` pauses playback
 *   after the current track ends (or `tracksRemaining`-th upcoming track
 *   if specified, default `1`). If `fadeMs` is provided, the fade kicks
 *   in `fadeMs` milliseconds before the scheduled track-end position.
 *
 * Calling this while a timer is already active replaces it. The volume
 * is restored to its pre-fade value when the timer is replaced or
 * cancelled with `null`.
 *
 * Note on user pause/resume: the timer keeps counting through manual
 * pauses. Sleep intent is independent of user pause state — if a user
 * pauses for a phone call mid-timer, resuming should still expire on
 * schedule.
 */
export async function setSleepTimer(
  mode: SleepTimerMode | null
): Promise<void> {
  const normalized = mode === null ? null : validateSleepTimerMode(mode);
  return TrackPlayer.setSleepTimer(
    normalized === null ? null : serializeSleepTimerMode(normalized)
  );
}

/**
 * Returns a snapshot of the current sleep-timer state. When inactive,
 * `active` is `false` and other fields are omitted.
 */
export async function getSleepTimer(): Promise<SleepTimerStatus> {
  const raw = await TrackPlayer.getSleepTimer();
  return parseSleepTimerStatus(raw);
}

/**
 * Presents the system AirPlay route picker on iOS.
 *
 * On Android and web this rejects with an error — AirPlay is an Apple-only
 * routing technology. Use the cross-platform `<AirPlayRoutePicker />`
 * component for inline UI; this method is for cases where you need to
 * trigger the picker programmatically (e.g. from a custom button).
 *
 * iOS-only. Uses the documented `sendActions(for: .touchUpInside)`
 * workaround on the underlying `AVRoutePickerView`'s internal button.
 */
export async function presentAirPlayPicker(): Promise<void> {
  if (Platform.OS !== 'ios') {
    throw new Error('AirPlay is not supported on ' + Platform.OS);
  }
  return TrackPlayer.presentAirPlayPicker();
}

/**
 * Returns the currently active output audio devices (synchronously).
 *
 * The value is read from a mirror that native maintains by subscribing
 * to the system route-change notification (AVAudioSession on iOS,
 * AudioManager.AudioDeviceCallback on Android), so this is safe to
 * call from a render path for initial UI.
 *
 * Returns an empty array when no audio session is configured yet
 * (i.e. before {@link setupPlayer}).
 *
 * See {@link Event.AudioRouteChanged} for the event that fires
 * whenever this value changes.
 */
export function getAudioRoute(): AudioOutputPort[] {
  return TrackPlayer.getAudioRoute() as unknown as AudioOutputPort[];
}

/**
 * Like {@link getAudioRoute} but re-queries the system fresh and also
 * returns input ports (microphones). Prefer the sync variant for
 * render-path reads; use this when you need inputs or when you suspect
 * the mirror may be stale (Android pre-API 30 can occasionally miss
 * fast plug-unplug sequences).
 */
export async function getAudioRouteAsync(): Promise<{
  inputs: AudioOutputPort[];
  outputs: AudioOutputPort[];
}> {
  return (await TrackPlayer.getAudioRouteAsync()) as unknown as {
    inputs: AudioOutputPort[];
    outputs: AudioOutputPort[];
  };
}

/**
 * acquires the wake lock of MusicService (android only.)
 */
export async function acquireWakeLock() {
  if (!isAndroid) return;
  TrackPlayer.acquireWakeLock();
}

/**
 * acquires the wake lock of MusicService (android only.)
 */
export async function abandonWakeLock() {
  if (!isAndroid) return;
  TrackPlayer.abandonWakeLock();
}

/**
 * get onStartCommandIntent is null or not (Android only.). this is used to identify
 * if musicservice is restarted or not.
 */
export async function validateOnStartCommandIntent(): Promise<boolean> {
  if (!isAndroid) return true;
  return TrackPlayer.validateOnStartCommandIntent();
}

// MARK: - Browse Tree API (Android Auto D1a, iOS CarPlay D2)

/**
 * Internal: tracks the active resolver subscription so that subsequent calls
 * to {@link setBrowseTree} replace any prior listener without leaking.
 */
let browseResolverSubscription: EmitterSubscription | null = null;

/**
 * Sanitize a `BrowseNode` for transport across the bridge. We strip
 * `children` because it is rebuilt lazily from subsequent resolver calls;
 * sending pre-populated children would cause the native side to also call
 * back for them and double-emit.
 *
 * `extras` is forwarded when it is a plain object: the CarPlay scene
 * delegate reads it from the wire node and hands it back in the
 * `RemotePlayId` payload when a playable item is tapped. Everything on the
 * wire is JSON-serialisable (strings, booleans, and the JSON-only
 * `extras` object), which is what lets native persist a snapshot of the
 * last answer per parent id.
 */
function childrenStyleToWire(
  style: BrowseChildrenStyle | undefined
): Record<string, 'list' | 'grid'> {
  const wire: Record<string, 'list' | 'grid'> = {};
  for (const kind of ['browsable', 'playable'] as const) {
    const layout = style?.[kind];
    if (layout === 'list' || layout === 'grid') wire[kind] = layout;
  }
  return wire;
}

function browseNodeToWire(node: BrowseNode): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    id: node.id,
    title: node.title,
    subtitle: node.subtitle,
    iconUrl: node.iconUrl,
    playable: !!node.playable,
    browsable: !!node.browsable,
  };
  const childrenStyle = childrenStyleToWire(node.childrenStyle);
  if (node.browsable && Object.keys(childrenStyle).length > 0) {
    wire.childrenStyle = childrenStyle;
  }
  if (
    node.extras !== undefined &&
    node.extras !== null &&
    typeof node.extras === 'object' &&
    !Array.isArray(node.extras)
  ) {
    wire.extras = node.extras;
  }
  return wire;
}

/**
 * Wire form of a resolver's answer. A {@link BrowseMessage} travels as a
 * single element with a `message` key and no `id`, which the CarPlay
 * bridge recognises. Android Auto gets `[]` for a message.
 */
function browseAnswerToWire(
  answer: BrowseNode[] | BrowseMessage
): Record<string, unknown>[] {
  if (Array.isArray(answer)) return answer.map(browseNodeToWire);
  if (Platform.OS !== 'ios') return [];
  return [
    {
      message: {
        kind: answer.kind,
        title: answer.title,
        subtitle: answer.subtitle,
      },
    },
  ];
}

/**
 * Registers a browse tree for in-car media surfaces.
 *
 * On Android, this wires up the `MediaBrowserService` so Android Auto can
 * browse and play content provided by your app. On iOS it drives the
 * CarPlay scene delegate: the root list (or the tabs configured with
 * {@link setCarPlayTabs}) is populated from the resolver. Calling this
 * again with the same `rootId` while CarPlay is connected refreshes the
 * visible lists in place instead of resetting the navigation stack.
 *
 * The `resolver` is invoked in JS in response to native
 * `BrowseChildrenRequested` events. It must return the children of the
 * given parent id; the root call receives the `rootId` you passed in. Cache
 * results in your resolver if computing them is expensive. On Android the
 * browser service additionally keeps an in-memory cache of answers for
 * ~30 seconds per parent id (cleared whenever this is called); iOS asks
 * the resolver every time a list is shown.
 *
 * Both platforms persist the root id and a bounded snapshot of the last
 * answer per parent id. When the car asks for children while JS is not
 * running (cold start) or the resolver does not answer within 10 seconds,
 * native serves that snapshot (or an empty list) so the dashboard never
 * hangs; a later answer from JS is not delivered to that request but
 * refreshes the snapshot. Listen for {@link Event.BrowseRefreshRequested}
 * to refresh content when a car starts browsing.
 *
 * @param rootId Identifier of the root node. Returned from the native
 *               `onGetRoot()`.
 * @param resolver Async function that yields the children of a given
 *                 parent id. Throwing or rejecting yields an empty list.
 * @param options `childrenStyle` lays out the root's children as a list
 *                or a grid on Android Auto.
 */
export async function setBrowseTree(
  rootId: string,
  resolver: BrowseResolver,
  options: BrowseTreeOptions = {}
): Promise<void> {
  // Tear down any prior subscription so we don't accumulate listeners.
  browseResolverSubscription?.remove();
  browseResolverSubscription = subscribeNative(
    Event.BrowseChildrenRequested,
    async (...args: unknown[]) => {
      const payload = args[0] as {
        parentId: string;
        requestId: number;
        query?: string;
      };
      const { parentId, requestId } = payload;
      // D1b: Android Auto's voice-search hand-off is encoded as a
      // `"search:"`-prefixed parentId. The native side also ships the raw
      // query in the event payload so resolvers don't have to re-parse it;
      // fall back to slicing the prefix off the parentId for forward-compat
      // with older native builds (or future hosts that emit only one of
      // the two).
      let query: string | undefined = payload.query;
      if (
        query === undefined &&
        parentId.startsWith(BROWSE_SEARCH_PARENT_ID_PREFIX)
      ) {
        query = parentId.slice(BROWSE_SEARCH_PARENT_ID_PREFIX.length);
      }
      let answer: BrowseNode[] | BrowseMessage = [];
      try {
        answer = (await resolver(parentId, query)) ?? [];
      } catch {
        // Swallow resolver errors — return an empty list so the dashboard
        // shows a graceful empty state instead of hanging.
        answer = [];
      }
      // Always reply (even with []) so the native pending-result detaches.
      TrackPlayer.provideBrowseChildren(requestId, browseAnswerToWire(answer));
    }
  );
  TrackPlayer.setBrowseRootChildrenStyle?.(
    childrenStyleToWire(options.childrenStyle)
  );
  return TrackPlayer.setBrowseTree(rootId);
}

/**
 * Removes the browse tree. After this returns, the Android Auto dashboard
 * will see an empty/unbrowsable surface for this app and CarPlay shows an
 * empty list. The persisted root id, CarPlay tabs and children snapshots
 * are deleted as well. Existing playback is unaffected.
 */
export async function clearBrowseTree(): Promise<void> {
  browseResolverSubscription?.remove();
  browseResolverSubscription = null;
  return TrackPlayer.clearBrowseTree();
}

/**
 * Reports what native has persisted from the last {@link setBrowseTree}
 * call: Android stores the root id in SharedPreferences, iOS in
 * NSUserDefaults. This is the root Android Auto / CarPlay are served on a
 * cold start before JS registers its resolver. Resolves
 * `{ hasPersistedTree: false }` on web, on native builds without the
 * method, or on error.
 */
export async function getBrowseTreeInfo(): Promise<BrowseTreeInfo> {
  if (!TrackPlayer?.getBrowseTreeInfo) return { hasPersistedTree: false };
  try {
    const raw = (await TrackPlayer.getBrowseTreeInfo()) as {
      hasPersistedTree?: unknown;
      rootId?: unknown;
      publishCount?: unknown;
    } | null;
    const rootId =
      typeof raw?.rootId === 'string' && raw.rootId.length > 0
        ? raw.rootId
        : undefined;
    const hasPersistedTree = raw?.hasPersistedTree === true && !!rootId;
    if (!hasPersistedTree) return { hasPersistedTree };
    return typeof raw?.publishCount === 'number'
      ? { hasPersistedTree, rootId, publishCount: raw.publishCount }
      : { hasPersistedTree, rootId };
  } catch {
    return { hasPersistedTree: false };
  }
}

// MARK: - CarPlay (D2a — iOS only)

/**
 * Validate a `CarPlayTab` array. We only sanity-check `id` and `title`
 * because `iconAsset` is optional and freeform.
 *
 * Throws on malformed input rather than silently dropping items — surfacing
 * the bug at the call site is friendlier than rendering a half-broken tab
 * bar in the car dashboard.
 */
function validateCarPlayTabs(tabs: CarPlayTab[]): CarPlayTab[] {
  if (!Array.isArray(tabs)) {
    throw new Error('setCarPlayTabs: `tabs` must be an array');
  }
  const seen = new Set<string>();
  for (const tab of tabs) {
    if (!tab || typeof tab !== 'object') {
      throw new Error('setCarPlayTabs: each tab must be an object');
    }
    if (typeof tab.id !== 'string' || tab.id.length === 0) {
      throw new Error('setCarPlayTabs: each tab requires a non-empty `id`');
    }
    if (typeof tab.title !== 'string' || tab.title.length === 0) {
      throw new Error('setCarPlayTabs: each tab requires a non-empty `title`');
    }
    if (
      tab.iconAsset !== undefined &&
      (typeof tab.iconAsset !== 'string' || tab.iconAsset.length === 0)
    ) {
      throw new Error(
        'setCarPlayTabs: `iconAsset`, when present, must be a non-empty string'
      );
    }
    // D2b: `searchTemplate` is an iOS-only opt-in that toggles the
    // per-tab `CPSearchTemplate` button. Surface bad input at the call
    // site rather than letting native silently drop the bit.
    if (
      tab.searchTemplate !== undefined &&
      typeof tab.searchTemplate !== 'boolean'
    ) {
      throw new Error(
        'setCarPlayTabs: `searchTemplate`, when present, must be a boolean'
      );
    }
    if (seen.has(tab.id)) {
      throw new Error(
        `setCarPlayTabs: duplicate tab id ${JSON.stringify(tab.id)}`
      );
    }
    seen.add(tab.id);
  }
  return tabs.map((tab) => ({
    id: tab.id,
    title: tab.title,
    iconAsset: tab.iconAsset,
    searchTemplate: tab.searchTemplate,
  }));
}

/**
 * Configure the CarPlay root template's top-level tabs.
 *
 * Pass an array of `{ id, title, iconAsset?, searchTemplate? }` to render
 * a `CPTabBarTemplate` at the root, with one nested `CPListTemplate` per
 * tab. Each tab's items are resolved lazily via the same `BrowseResolver`
 * registered with `setBrowseTree(...)` — the tab's `id` is passed as the
 * `parentId`.
 *
 * D2b: when a tab sets `searchTemplate: true`, the scene delegate attaches
 * a "Search" nav-bar button to its list template. Typed queries flow back
 * through the same `BrowseResolver` with a synthetic `parentId` of
 * `"search:<query>"` — see `src/interfaces/Browse.ts` for the convention.
 *
 * Pass `[]` (or never call this method) to fall back to the single
 * top-level `CPListTemplate` driven by the resolver's response to the
 * `rootId` you passed to `setBrowseTree(...)`.
 *
 * iOS only. On Android the call rejects with a clear error so apps that
 * want a unified cross-platform call site can wrap it in a try/catch
 * (or simply skip the call when `Platform.OS !== 'ios'`). On web the
 * native side is a no-op.
 *
 * The tab list is applied to the live CarPlay scene immediately when one
 * is connected; otherwise it is stored and applied on next connect. It is
 * persisted across launches. With an unchanged root id, a changed tab set
 * is applied in place (`CPTabBarTemplate updateTemplates:`) and an
 * identical one just refreshes the visible lists. CarPlay
 * scenes only attach when the host app declares the
 * `com.apple.developer.carplay-audio` entitlement, so calling this on a
 * non-entitled build is safe — the tabs are stored but never displayed.
 */
export async function setCarPlayTabs(tabs: CarPlayTab[]): Promise<void> {
  if (Platform.OS === 'android') {
    throw new Error('setCarPlayTabs: Not supported on Android');
  }
  const sanitized = validateCarPlayTabs(tabs);
  return TrackPlayer.setCarPlayTabs(sanitized);
}

// MARK: - Cast (Chromecast / Google Cast) API

const VALID_CAST_STATES: ReadonlySet<CastState> = new Set([
  'no-devices',
  'available',
  'connecting',
  'connected',
]);

function normalizeCastState(value: unknown): CastState {
  return typeof value === 'string' && VALID_CAST_STATES.has(value as CastState)
    ? (value as CastState)
    : 'no-devices';
}

/**
 * Returns the current state of the Cast (Chromecast / Google Cast) subsystem.
 *
 * - On Android with the Cast SDK linked and the host app's manifest wired to
 *   the bundled `CastOptionsProviderImpl`, this reflects the live state.
 * - On Android with the SDK absent at runtime (Gradle flag off, ProGuard
 *   stripping, etc.) this resolves to `'no-devices'`.
 * - On iOS with the `Cast` Pod subspec included, this reflects the live
 *   `GCKCastContext.castState`. Without the subspec it resolves to
 *   `'no-devices'`.
 * - On web this resolves to `'no-devices'`.
 */
export async function castGetState(): Promise<CastState> {
  if (!TrackPlayer?.castGetState) return 'no-devices';
  try {
    return normalizeCastState(await TrackPlayer.castGetState());
  } catch {
    return 'no-devices';
  }
}

/**
 * Lists Cast receivers currently visible on the local network. Returns an
 * empty array when the Cast SDK is unavailable.
 */
export async function castGetDevices(): Promise<CastDevice[]> {
  if (!TrackPlayer?.castGetDevices) return [];
  try {
    const devices = (await TrackPlayer.castGetDevices()) as unknown;
    if (!Array.isArray(devices)) return [];
    return devices.filter(
      (d): d is CastDevice =>
        !!d &&
        typeof (d as CastDevice).id === 'string' &&
        typeof (d as CastDevice).name === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * Initiates a connection to a Cast receiver by id. The promise resolves once
 * the request has been dispatched; observe {@link Event.CastStateChanged} and
 * {@link Event.CastDeviceConnected} for completion.
 *
 * Rejects when the Cast SDK is unavailable.
 */
export async function castConnect(deviceId: string): Promise<void> {
  if (!TrackPlayer?.castConnect) {
    throw new Error('Cast SDK is not available on this build/platform');
  }
  return TrackPlayer.castConnect(deviceId);
}

/**
 * Disconnects from the active Cast receiver, returning playback to the local
 * device. Resolves to a no-op when not connected or the SDK is unavailable.
 */
export async function castDisconnect(): Promise<void> {
  if (!TrackPlayer?.castDisconnect) return;
  try {
    await TrackPlayer.castDisconnect();
  } catch {
    // best-effort: a disconnect that fails because we never connected is fine
  }
}
