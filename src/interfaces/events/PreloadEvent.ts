/**
 * Reasons emitted with `PreloadFailed`.
 *
 * - `cellular-blocked`: preload was skipped because the active network is
 *   metered and `cellularPreload` is not enabled.
 * - `cancelled`: preload was cancelled via `cancelPreload()` before completion.
 * - `network`: a network error prevented preload completion.
 * - `unknown`: an unspecified error occurred — `error` carries details.
 */
export type PreloadFailedReason =
  | 'cellular-blocked'
  | 'cancelled'
  | 'network'
  | 'unknown';

/**
 * Fired periodically while preloading is in progress.
 *
 * Emitted at roughly 10Hz (debounced) per track being preloaded.
 */
export interface PreloadProgressEvent {
  /** Index in the queue of the track being preloaded. */
  trackIndex: number;
  /** Number of bytes loaded so far for this track. */
  bytesLoaded: number;
  /**
   * Total bytes for this track, when known. Streaming sources may not report
   * a total — in that case this field is omitted.
   */
  bytesTotal?: number;
}

/**
 * Fired when an individual track has finished preloading.
 */
export interface PreloadCompletedEvent {
  trackIndex: number;
}

/**
 * Fired when a preload attempt for an individual track fails or is skipped.
 */
export interface PreloadFailedEvent {
  trackIndex: number;
  reason: PreloadFailedReason;
  /** Optional human-readable error message from the underlying platform. */
  error?: string;
}
