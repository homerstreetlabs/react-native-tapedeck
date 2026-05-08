// Modified 2026-05-08 for react-native-audio-player: add sleep timer API
// (setSleepTimer, getSleepTimer) and D1a setBrowseTree / clearBrowseTree
// (Android Auto / CarPlay foundation) plus the JS-side resolver-wrapper
// around the BrowseChildrenRequested event. See `src/interfaces/Browse.ts`
// for the data shape.
import { AppRegistry, NativeEventEmitter, Platform } from 'react-native';
import type { EmitterSubscription } from 'react-native';

import { Event, RepeatMode } from './constants';
import type {
  AddTrack,
  BrowseNode,
  BrowseResolver,
  EventPayloadByEvent,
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

const isAndroid = Platform.OS === 'android';
const emitter = new NativeEventEmitter(TrackPlayer);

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
  return {
    ...track,
    url: resolveImportedAssetOrPath(track.url),
    artwork: resolveImportedAssetOrPath(track.artwork),
  };
}

// MARK: - General API

/**
 * Initializes the player with the specified options.
 *
 * @param options The options to initialize the player with.
 * @see https://doublesymmetry.github.io/react-native-track-player/docs/api/functions/lifecycle
 */
export async function setupPlayer(options: PlayerOptions = {}): Promise<void> {
  return TrackPlayer.setupPlayer(options);
}

/**
 * Register the playback service. The service will run as long as the player runs.
 */
export function registerPlaybackService(factory: () => ServiceHandler) {
  if (isAndroid) {
    // Registers the headless task
    AppRegistry.registerHeadlessTask('TrackPlayer', factory);
  } else if (Platform.OS === 'web') {
    factory()();
  } else {
    // Initializes and runs the service in the next tick
    setImmediate(factory());
  }
}

export function addEventListener<T extends Event>(
  event: T,
  listener: EventPayloadByEvent[T] extends never
    ? () => void
    : (event: EventPayloadByEvent[T]) => void
) {
  return emitter.addListener(event, listener);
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
 * @see https://doublesymmetry.github.io/react-native-track-player/docs/api/functions/player#updateoptionsoptions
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
 * Updates the metadata content of the notification (Android) and the Now Playing Center (iOS)
 * without affecting the data stored for the current track.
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
 * This is the equivalent of calling `TrackPlayer.play()` when `playWhenReady = true`
 * or `TrackPlayer.pause()` when `playWhenReady = false`.
 */
export async function setPlayWhenReady(
  playWhenReady: boolean
): Promise<boolean> {
  return TrackPlayer.setPlayWhenReady(playWhenReady);
}

/**
 * Gets whether the player will play automatically when it is ready to do so.
 */
export async function getPlayWhenReady(): Promise<boolean> {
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
 * @see https://doublesymmetry.github.io/react-native-track-player/docs/api/constants/repeat-mode
 */
export async function setQueue(tracks: Track[]): Promise<void> {
  return TrackPlayer.setQueue(tracks);
}

/**
 * Sets the queue repeat mode.
 *
 * @param repeatMode The repeat mode to set.
 * @see https://doublesymmetry.github.io/react-native-track-player/docs/api/constants/repeat-mode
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
 * Gets the whole queue.
 */
export async function getQueue(): Promise<Track[]> {
  return TrackPlayer.getQueue() as unknown as Track[];
}

/**
 * Gets the index of the active track in the queue or undefined if there is no
 * current track.
 */
export async function getActiveTrackIndex(): Promise<number | undefined> {
  return (await TrackPlayer.getActiveTrackIndex()) ?? undefined;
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
 */
export async function getProgress(): Promise<Progress> {
  return (await TrackPlayer.getProgress()) as Progress;
}

/**
 * Gets the playback state of the player.
 *
 * @see https://doublesymmetry.github.io/react-native-track-player/docs/api/constants/state
 */
export async function getPlaybackState(): Promise<PlaybackState> {
  return (await TrackPlayer.getPlaybackState()) as PlaybackState;
}

/**
 * Gets the queue repeat mode.
 *
 * @see https://doublesymmetry.github.io/react-native-track-player/docs/api/constants/repeat-mode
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
 */
function browseNodeToWire(node: BrowseNode): Record<string, unknown> {
  return {
    id: node.id,
    title: node.title,
    subtitle: node.subtitle,
    iconUrl: node.iconUrl,
    playable: !!node.playable,
    browsable: !!node.browsable,
  };
}

/**
 * Registers a browse tree for in-car media surfaces.
 *
 * On Android, this wires up the `MediaBrowserService` so Android Auto can
 * browse and play content provided by your app. On iOS this stores the
 * resolver in JS only — the iOS native side is a no-op until D2 (CarPlay)
 * lands.
 *
 * The `resolver` is invoked in JS in response to native
 * `BrowseChildrenRequested` events. It must return the children of the
 * given parent id; the root call receives the `rootId` you passed in. Cache
 * results in your resolver if computing them is expensive — the native
 * layer also caches recent responses for ~30 seconds to keep dashboard
 * scrolling snappy.
 *
 * @param rootId Identifier of the root node. Returned from the native
 *               `onGetRoot()`.
 * @param resolver Async function that yields the children of a given
 *                 parent id. Throwing or rejecting yields an empty list.
 */
export async function setBrowseTree(
  rootId: string,
  resolver: BrowseResolver
): Promise<void> {
  // Tear down any prior subscription so we don't accumulate listeners.
  browseResolverSubscription?.remove();
  browseResolverSubscription = emitter.addListener(
    Event.BrowseChildrenRequested,
    async (payload: { parentId: string; requestId: number }) => {
      const { parentId, requestId } = payload;
      let children: BrowseNode[] = [];
      try {
        children = (await resolver(parentId)) ?? [];
      } catch {
        // Swallow resolver errors — return an empty list so the dashboard
        // shows a graceful empty state instead of hanging.
        children = [];
      }
      // Always reply (even with []) so the native pending-result detaches.
      TrackPlayer.provideBrowseChildren(
        requestId,
        children.map(browseNodeToWire)
      );
    }
  );
  return TrackPlayer.setBrowseTree(rootId);
}

/**
 * Removes the browse tree. After this returns, the Android Auto dashboard
 * will see an empty/unbrowsable surface for this app. Existing playback is
 * unaffected.
 */
export async function clearBrowseTree(): Promise<void> {
  browseResolverSubscription?.remove();
  browseResolverSubscription = null;
  return TrackPlayer.clearBrowseTree();
}
