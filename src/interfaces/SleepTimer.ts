/**
 * Sleep timer mode.
 *
 * - `duration`: Pause playback after `ms` milliseconds.
 * - `endOfTrack`: Pause playback after the current (`tracksRemaining`
 *   defaulting to `1`) or the Nth upcoming track ends. Each loop of a track
 *   playing with `RepeatMode.Track` counts as that track ending.
 *
 * Both modes accept an optional `fadeMs` that enables an `x²` curve
 * volume fade-out applied during the last `fadeMs` milliseconds before
 * the timer expires.
 */
export type SleepTimerMode =
  | { type: 'duration'; ms: number; fadeMs?: number }
  | { type: 'endOfTrack'; tracksRemaining?: number; fadeMs?: number };

/**
 * Snapshot of the current sleep-timer state, returned by
 * `TrackPlayer.getSleepTimer()`.
 */
export interface SleepTimerStatus {
  /** Whether a sleep timer is currently armed. */
  active: boolean;
  /** The mode the timer was armed with (omitted when inactive). */
  mode?: SleepTimerMode;
  /**
   * Approximate milliseconds remaining until the timer expires.
   * Only meaningful for `duration` timers; for `endOfTrack` timers
   * this is omitted because the remaining time depends on track
   * positions and is not a fixed countdown.
   */
  remainingMs?: number;
}
