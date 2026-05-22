import type { Track } from '../Track';

/**
 * Fired when the effective metadata view of the active item changes —
 * either because stream-driven metadata (ICY / ID3 / common metadata)
 * merged into the active track in place, or because the host app
 * called `updateMetadataForTrack(currentIndex, ...)`. The payload
 * carries the merged track (i.e., the original queue item with the
 * incoming metadata applied).
 *
 * This event sits next to {@link MetadataCommonReceived} (raw stream
 * truth — useful for scrobbling and analytics where you want the
 * unmodified payload) and {@link PlaybackActiveTrackChanged} (which
 * fires only on item-level transitions, not on metadata-only
 * mutations of the active item).
 *
 * Stream-driven merges are gated by the player-options flag
 * `mergeStreamMetadata`; when that flag is `false` the merger and
 * this event stay quiet but `MetadataCommonReceived` still fires.
 */
export interface MediaMetadataChangedEvent {
  /** Index of the affected track in the queue. */
  index: number;
  /** The merged track — the original queue item with the incoming
   * stream metadata applied for fields the stream provided. Fields
   * the stream didn't mention are left at their existing value. */
  track: Track;
}
