import type { SleepTimerMode } from '../SleepTimer';

/**
 * Fired when a sleep timer expires (immediately before playback is paused
 * by the timer).
 */
export interface SleepTimerExpiredEvent {
  /** The mode that was armed when the timer expired. */
  mode: SleepTimerMode;
}

/**
 * Fired ~1Hz while a sleep timer is active. For `endOfTrack` timers
 * `remainingMs` may be `undefined` since there is no fixed countdown.
 */
export interface SleepTimerTickEvent {
  /** Approximate milliseconds remaining until expiry. */
  remainingMs?: number;
  /** The mode currently armed. */
  mode: SleepTimerMode;
}
