// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { ResourceObject } from './ResourceObject';
import { MediaItemPlayable } from '../constants';

/**
 * A node in the **browse tree** that Android Auto and CarPlay
 * dashboards render. Returned from your browse resolver (see
 * `TrackPlayer.setBrowseTree`) when a media controller asks for the
 * children of a parent id.
 *
 * **This is not the queue item type.** Queue items use {@link Track},
 * which carries the audio URL, headers, pitch algorithm, app-defined
 * `extras`, etc. `MediaItem` carries the *display* shape native
 * dashboards expect — title, subtitle, icon, browsable-vs-playable —
 * and is consumed only by the native browse-service IPC. To turn a
 * tap on a playable MediaItem into actual playback, listen for
 * {@link Event.RemotePlayId} on the JS side and call
 * `TrackPlayer.load(...)` / `add(...)` with the matching Track.
 */
export interface MediaItem {
  /** Stable identifier for this node. Returned on {@link Event.RemotePlayId} when the user taps a playable item. */
  mediaId: string;
  title: string;
  subtitle?: string;
  /** mediaUri doesn't seem to work. Use {@link Event.RemotePlayId} to handle playback instead. */
  mediaUri?: string | ResourceObject;
  iconUri?: string | ResourceObject;
  /** `playable` has two states: `MediaItemPlayable.MediaBrowsable` for a folder/category node, or any other string for a playable leaf. */
  playable: MediaItemPlayable.MediaBrowsable | string;
  groupTitle?: string;
  contentStyle?: string;
  childrenPlayableContentStyle?: string;
  childrenBrowsableContentStyle?: string;
  /** String representation of a number between 0 and 1; renders as a per-item progress bar on supported dashboards. */
  playbackProgress?: string;
}
