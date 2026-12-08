// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { RatingType } from '../constants';

export interface TrackMetadataBase {
  /** The track title */
  title?: string;
  /** The track album */
  album?: string;
  /** The track artist */
  artist?: string;
  /** The track duration in seconds */
  duration?: number;
  /** The track artwork */
  artwork?: string;
  /** track description */
  description?: string;
  /** track mediaId */
  mediaId?: string;
  /** The track genre */
  genre?: string;
  /** The track release date in [RFC 3339](https://www.ietf.org/rfc/rfc3339.txt) */
  date?: string;
  /** The track rating */
  rating?: RatingType;
  /**
   * Marks the track as a live (Icecast / Shoutcast / web-radio) stream.
   *
   * Set this for any endless stream. It drives three behaviours:
   *
   * - **Lock screen / Control Center (iOS):** the scrubber renders as a
   *   live indicator instead of a seek bar.
   * - **Caching (both platforms):** live streams are never written to the
   *   audio cache. Caching an endless stream grows without bound, the
   *   bytes are never replayed, and on iOS the cache-fronted item swap
   *   breaks ICY `StreamTitle` metadata delivery — the inline "now
   *   playing" title would freeze on the first song.
   * - **Preloading (both platforms):** live tracks are skipped by
   *   `preloadNext`, which drives completion off a finite duration that
   *   an endless stream never reaches.
   **/
  isLiveStream?: boolean;
}
