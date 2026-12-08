// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { JsonObject } from '../Json';

export interface RemotePlayIdEvent {
  /** The track id */
  id: string;
  /**
   * App-defined metadata from the `BrowseNode.extras` that was tapped.
   * Only present when the browse item had extras; `undefined` for
   * items without extras or for `RemotePlayId` events from sources
   * other than the browse tree (e.g. media buttons).
   */
  extras?: JsonObject;
}
