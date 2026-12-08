// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { PitchAlgorithm, TrackType } from '../constants';
import type { JsonObject } from './Json';
import type { ResourceObject } from './ResourceObject';
import type { TrackMetadataBase } from './TrackMetadataBase';

export interface Track extends TrackMetadataBase {
  url: string;
  type?: TrackType;
  /** The user agent HTTP header */
  userAgent?: string;
  /** Mime type of the media file */
  contentType?: string;
  /** (iOS only) The pitch algorithm to apply to the sound. */
  pitchAlgorithm?: PitchAlgorithm;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  headers?: { [key: string]: any };
  /**
   * App-defined metadata to carry with the queue item. Survives the
   * round-trip through native (iOS NSDictionary / Android Bundle) so it
   * comes back unchanged from `getActiveTrack()`, `getQueue()`, and the
   * `PlaybackActiveTrackChanged` event payload.
   *
   * Values must be JSON-serializable — see {@link JsonValue}. Use this
   * for things like a server-side track id, episode number, playlist
   * source, analytics tags, etc. Don't put anything sensitive here:
   * extras are visible to any code that can read the queue.
   */
  extras?: JsonObject;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

export type AddTrack = Track & {
  url: string | ResourceObject;
  artwork?: string | ResourceObject;
};
