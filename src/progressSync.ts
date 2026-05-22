// Modified 2026-05-22 for react-native-audio-player: PR 4 — Progress Sync.
// JS-side scheduler + HTTP client; native owns only the per-track
// persistent position cache (`progressSync*` TurboModule methods).
//
// The split is deliberate: keeping the HTTP client in JS makes it easy
// for apps to pass auth headers from app state, swap fetch, or stub it
// in tests. Native persistence makes sure a hard kill mid-track doesn't
// lose the last-known position — the next launch can call
// `getLastKnownPosition(trackId)` and seek to it.

import { Platform } from 'react-native';

import TrackPlayer, { type Spec } from './NativeTrackPlayer';
import { Event } from './constants/Event';
import {
  type PersistedProgress,
  type ProgressSyncConfig,
  type ProgressSyncPayload,
  resolveTrackId,
} from './interfaces/ProgressSync';
import type { Track } from './interfaces/Track';
import { addEventListener } from './trackPlayer';

// ---- Module-local scheduler state --------------------------------

interface ActiveSchedulerState {
  config: Required<Omit<ProgressSyncConfig, 'headers'>> &
    Pick<ProgressSyncConfig, 'headers'>;
  /** The current active track, kept in sync via PlaybackActiveTrackChanged. */
  activeTrack: Track | undefined;
  /** Subscriptions returned by `addEventListener`. */
  unsubscribers: Array<() => void>;
  /** `setInterval` handle for the periodic POST tick. */
  intervalHandle: ReturnType<typeof setInterval> | undefined;
  /** Latest progress snapshot from PlaybackProgressUpdated. */
  lastProgress: { positionSec: number; durationSec: number } | undefined;
  /** ts of the last successful POST — used to decide if a new POST is due. */
  lastPostAt: number;
  /** Pending retry timer (exponential backoff after a failed POST). */
  retryHandle: ReturnType<typeof setTimeout> | undefined;
  /** Current backoff in ms, doubled on every failure (capped at 60_000). */
  retryDelayMs: number;
  /** Most recent payload that hasn't been ACK'd yet. */
  pending: ProgressSyncPayload | undefined;
}

let state: ActiveSchedulerState | undefined;

const DEFAULT_INTERVAL_MS = 30_000;
const INITIAL_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;

// ---- Public API --------------------------------------------------

/**
 * Configure server-side progress sync. The library:
 *
 *   - Subscribes to `PlaybackProgressUpdated` / `PlaybackActiveTrackChanged`.
 *   - Writes `{trackId → {positionSec, durationSec, ts}}` to the native
 *     persistent cache on every tick (cheap; survives process death).
 *   - POSTs the same record to `config.endpoint` at most once per
 *     `config.intervalMs`, with exponential-backoff retry on failure.
 *
 * Pass `null` to disable. Calling `configureProgressSync` while a
 * previous configuration is active replaces it (clean teardown of the
 * old subscriptions / timers happens automatically).
 */
export async function configureProgressSync(
  config: ProgressSyncConfig | null
): Promise<void> {
  teardownScheduler();

  if (config === null) return;
  if (!config.endpoint || typeof config.endpoint !== 'string') {
    throw new Error('progressSync.endpoint must be a non-empty string');
  }

  const normalized = {
    endpoint: config.endpoint,
    headers: config.headers,
    intervalMs: Math.max(1_000, config.intervalMs ?? DEFAULT_INTERVAL_MS),
    trackIdField: config.trackIdField ?? 'mediaId',
  };

  const scheduler: ActiveSchedulerState = {
    config: normalized,
    activeTrack: undefined,
    unsubscribers: [],
    intervalHandle: undefined,
    lastProgress: undefined,
    lastPostAt: 0,
    retryHandle: undefined,
    retryDelayMs: INITIAL_RETRY_MS,
    pending: undefined,
  };

  // Subscribe to the active-track + progress event streams. Both are
  // forwarded into a single `lastProgress` snapshot so the interval
  // tick can read a coherent value without locking.
  scheduler.unsubscribers.push(
    addEventListener(Event.PlaybackActiveTrackChanged, ({ track }) => {
      scheduler.activeTrack = track;
      // A track change resets the "last-posted" clock so we don't
      // wait 30 s before sending the first sample for the new item.
      scheduler.lastPostAt = 0;
    }).remove
  );
  scheduler.unsubscribers.push(
    addEventListener(
      Event.PlaybackProgressUpdated,
      ({ position, duration }) => {
        scheduler.lastProgress = {
          positionSec: position,
          durationSec: duration,
        };
        persistLatest(scheduler).catch(() => undefined);
      }
    ).remove
  );

  scheduler.intervalHandle = setInterval(() => {
    maybePost(scheduler).catch(() => undefined);
  }, scheduler.config.intervalMs);

  state = scheduler;
}

/**
 * Returns the last-known position for `trackId` from the native cache,
 * or `null` if no entry exists. Reads survive process kill — the
 * common use is "resume from where the user left off" at app launch:
 *
 * ```ts
 * const saved = await getLastKnownPosition(track.mediaId);
 * if (saved) await TrackPlayer.seekTo(saved.positionSec);
 * ```
 */
export async function getLastKnownPosition(
  trackId: string
): Promise<PersistedProgress | null> {
  const raw = (await (TrackPlayer as Spec).progressSyncGetPersisted(
    trackId
  )) as unknown;
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const positionSec = obj.positionSec;
  const durationSec = obj.durationSec;
  const updatedAt = obj.updatedAt;
  if (
    typeof positionSec !== 'number' ||
    typeof durationSec !== 'number' ||
    typeof updatedAt !== 'number'
  ) {
    return null;
  }
  return { positionSec, durationSec, updatedAt };
}

/**
 * Force-flush the pending progress sample to the configured endpoint
 * immediately, bypassing the interval throttle. Useful from
 * `AppState` `background` handlers when you want to make sure the
 * latest position is on the server before iOS suspends the process.
 *
 * Resolves once the request completes (success or final retry); does
 * not throw on a network failure — the sample is left in the pending
 * queue and the next interval tick will try again.
 */
export async function flushProgressSync(): Promise<void> {
  const s = state;
  if (!s) return;
  await maybePost(s, { force: true });
}

/**
 * Drop the persisted position for `trackId` (or for every track when
 * `trackId` is `null`). Call this when the user finishes a track or
 * explicitly clears their listening history.
 */
export async function clearLastKnownPosition(
  trackId: string | null = null
): Promise<void> {
  await (TrackPlayer as Spec).progressSyncClearPersisted(trackId);
}

// ---- Scheduler internals -----------------------------------------

function teardownScheduler() {
  if (!state) return;
  for (const off of state.unsubscribers) {
    try {
      off();
    } catch {
      /* best-effort */
    }
  }
  if (state.intervalHandle !== undefined) clearInterval(state.intervalHandle);
  if (state.retryHandle !== undefined) clearTimeout(state.retryHandle);
  state = undefined;
}

async function persistLatest(s: ActiveSchedulerState) {
  const trackId = resolveTrackId(s.activeTrack, s.config.trackIdField);
  const progress = s.lastProgress;
  if (!trackId || !progress) return;
  try {
    await (TrackPlayer as Spec).progressSyncPersist(
      trackId,
      progress.positionSec,
      progress.durationSec
    );
  } catch {
    // Persistence failure is non-fatal — we'll try again on the next tick.
  }
}

async function maybePost(
  s: ActiveSchedulerState,
  opts: { force?: boolean } = {}
): Promise<void> {
  const trackId = resolveTrackId(s.activeTrack, s.config.trackIdField);
  const progress = s.lastProgress;
  if (!trackId || !progress) return;

  const now = Date.now();
  if (!opts.force && now - s.lastPostAt < s.config.intervalMs) return;

  const payload: ProgressSyncPayload = {
    trackId,
    positionSec: progress.positionSec,
    durationSec: progress.durationSec,
    ts: now,
  };
  s.pending = payload;

  try {
    await postProgress(s.config.endpoint, s.config.headers, payload);
    s.lastPostAt = now;
    s.pending = undefined;
    s.retryDelayMs = INITIAL_RETRY_MS;
    if (s.retryHandle !== undefined) {
      clearTimeout(s.retryHandle);
      s.retryHandle = undefined;
    }
  } catch {
    scheduleRetry(s);
  }
}

function scheduleRetry(s: ActiveSchedulerState) {
  if (s.retryHandle !== undefined) clearTimeout(s.retryHandle);
  s.retryHandle = setTimeout(() => {
    s.retryHandle = undefined;
    s.retryDelayMs = Math.min(MAX_RETRY_MS, s.retryDelayMs * 2);
    maybePost(s, { force: true }).catch(() => undefined);
  }, s.retryDelayMs);
}

async function postProgress(
  endpoint: string,
  headers: Record<string, string> | undefined,
  payload: ProgressSyncPayload
): Promise<void> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(
      `progress sync failed: ${response.status} ${response.statusText}`
    );
  }
}

// ---- Module-shutdown safety --------------------------------------
// On RN web/dev environments without progress events, the scheduler
// is harmless: maybePost early-returns when `lastProgress` is unset.
// On native, the interval is the only background timer.

/** Exposed for tests — *not* part of the public API. @internal */
export const _internal = {
  isActive: () => state !== undefined,
  teardown: teardownScheduler,
  state: () => state,
  Platform,
};
