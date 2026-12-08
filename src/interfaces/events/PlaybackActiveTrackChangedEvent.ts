// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { Track } from '../Track';

/**
 * Why the active track changed.
 *
 * - `auto`: the previous track finished and playback moved on by itself.
 * - `seek`: a skip or jump (`skip`, `skipToNext`, `skipToPrevious`, or a
 *   remote next/previous) selected another track.
 * - `repeat`: a track playing with `RepeatMode.Track` looped back to its
 *   start, or a queue of one track looped with `RepeatMode.Queue`. `index`
 *   and `lastIndex` are the same.
 * - `playlistChanged`: the queue was edited, replaced or reset, or the
 *   current track was removed.
 */
export type ActiveTrackChangedReason =
  | 'auto'
  | 'seek'
  | 'repeat'
  | 'playlistChanged';

export interface PlaybackActiveTrackChangedEvent {
  /** The index of previously active track. */
  lastIndex?: number;

  /**
   * The previously active track or `undefined` when there wasn't a previously
   * active track.
   */
  lastTrack?: Track;

  /**
   * The position of the previously active track in seconds.
   */
  lastPosition: number;

  /**
   * The newly active track index or `undefined` if there is no longer an
   * active track.
   */
  index?: number;

  /**
   * The newly active track or `undefined` if there is no longer an
   * active track.
   */
  track?: Track;

  /**
   * Why the active track changed. Optional because a payload built by
   * app code (for example a test fixture) may leave it out; the player
   * always sets it.
   */
  reason?: ActiveTrackChangedReason;
}
