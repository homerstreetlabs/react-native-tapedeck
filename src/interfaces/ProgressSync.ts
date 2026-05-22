import type { Track } from './Track';

/**
 * Configuration for the Progress Sync subsystem (PR 4 of the gap-fill
 * series). When configured, the library:
 *
 *   1. Persists `{trackId → {positionSec, durationSec, updatedAt}}` on
 *      each player progress tick so a subsequent process launch can
 *      resume from the last-known position even after a hard kill.
 *   2. POSTs the same record to `endpoint` no more than once per
 *      `intervalMs` while a track is playing.
 *   3. Retries failed POSTs with exponential backoff (1 s → capped at
 *      60 s); the local cache is the source of truth, so a temporary
 *      network outage doesn't lose progress.
 *
 * Pass `null` to {@link TrackPlayer.configureProgressSync} to disable.
 */
export interface ProgressSyncConfig {
  /**
   * Absolute URL the library POSTs progress updates to. The request
   * body is a JSON object — see {@link ProgressSyncPayload}.
   */
  endpoint: string;

  /**
   * Extra HTTP headers attached to each request. Most apps want at
   * least `Authorization`; `Content-Type: application/json` is added
   * automatically and does not need to be specified here.
   */
  headers?: Record<string, string>;

  /**
   * Minimum interval between POSTs while playback is active, in
   * milliseconds. Progress events that arrive faster than this are
   * coalesced — only the latest position is sent. Defaults to
   * 30 000 ms (30 s), which is a sensible middle ground between
   * server load and crash-survival precision.
   */
  intervalMs?: number;

  /**
   * Name of the property on your {@link Track} object that holds the
   * stable identifier to send to the server (and use as the key in
   * the native persistent cache).
   *
   * Resolution looks like, in order:
   *
   *   1. `track.extras?.[trackIdField]` (when the value is a string)
   *   2. `track[trackIdField]` (top-level property)
   *   3. `track.mediaId` (always tried, even if `trackIdField` was set
   *      to something else and the lookup above missed)
   *   4. `track.url` (last resort — not stable across re-uploads)
   *
   * Defaults to `'mediaId'`, which means the resolution collapses to
   * `track.mediaId → track.url` for most apps.
   *
   * Naming note: this is the **property name on your Track object**.
   * The library always calls the resolved value `trackId` in its own
   * payloads and persistent storage — that label is fixed and not
   * affected by this setting. So if your Track shape stores the
   * server id under `extras.serverId`, set
   * `trackIdField: 'serverId'`; the POST body will still ship it as
   * `{ "trackId": "<your-server-id>", ... }`.
   */
  trackIdField?: string;
}

/**
 * Body shape sent to the configured endpoint on every sync tick. The
 * library does not currently support customising this shape — apps
 * that need a different envelope should set up a thin proxy server.
 */
export interface ProgressSyncPayload {
  /** Resolved track identifier — see {@link ProgressSyncConfig.trackIdField}. */
  trackId: string;
  /** Playback position in seconds. */
  positionSec: number;
  /** Track duration in seconds (`0` for live streams). */
  durationSec: number;
  /** `Date.now()` at the moment the payload was assembled. */
  ts: number;
}

/**
 * Returned by {@link TrackPlayer.getLastKnownPosition}.
 *
 * `null` when the library has no persisted entry for the given
 * `trackId` (i.e., progress sync was never configured, or has been
 * cleared, or this app has never played that track).
 */
export interface PersistedProgress {
  positionSec: number;
  durationSec: number;
  /** `Date.now()` when the entry was last refreshed. */
  updatedAt: number;
}

/**
 * Internal — passed to native to keep the spec dictionary serialisable
 * across the bridge. App code does not interact with this type.
 *
 * @internal
 */
export interface ProgressSyncNativeConfig {
  endpoint: string | null;
  /** Only the `mediaId`/`url`/extras lookup-relevant fields are passed.
   *  The fully-typed config lives in JS. */
  enabled: boolean;
}

/**
 * @internal helper — resolves the configured track-id field for a
 * given Track. Exported so the JS scheduler and the public-API
 * helpers see the same lookup rules.
 */
export function resolveTrackId(
  track: Track | undefined,
  trackIdField: string = 'mediaId'
): string | null {
  if (!track) return null;
  const fromExtras = track.extras?.[trackIdField];
  if (typeof fromExtras === 'string' && fromExtras.length > 0) {
    return fromExtras;
  }
  const fromField = (track as Record<string, unknown>)[trackIdField];
  if (typeof fromField === 'string' && fromField.length > 0) {
    return fromField;
  }
  if (typeof track.mediaId === 'string' && track.mediaId.length > 0) {
    return track.mediaId;
  }
  if (typeof track.url === 'string' && track.url.length > 0) {
    return track.url;
  }
  return null;
}
