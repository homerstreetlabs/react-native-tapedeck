/**
 * Browse tree types for in-car media surfaces (Android Auto, CarPlay).
 *
 * The shape is intentionally cross-platform: it is consumed by the Android
 * `MediaBrowserService` foundation in D1a and will be reused by the iOS
 * CarPlay foundation in D2 (`CPListItem` mapping).
 *
 * The native side never holds the resolver — the resolver function lives in
 * JS only. When a host (Android Auto, CarPlay) asks for the children of a
 * given parent id, the native side emits the `BrowseChildrenRequested`
 * event; JS responds via the internal `provideBrowseChildren` IPC method.
 * See `setBrowseTree` in `trackPlayer.ts` for the wrapper around this dance.
 */
export interface BrowseNode {
  /** Stable identifier for this node. Used by Android Auto / CarPlay to
   *  request children of this node and to identify playable items. */
  id: string;
  /** Title shown in the dashboard list. */
  title: string;
  /** Optional secondary line. */
  subtitle?: string;
  /** Optional artwork URL — must be remotely fetchable from the head unit. */
  iconUrl?: string;
  /** True when tapping this item should start playback. Maps to
   *  `MediaItem.FLAG_PLAYABLE` on Android. */
  playable: boolean;
  /** True when this node has children (a category/folder). Maps to
   *  `MediaItem.FLAG_BROWSABLE` on Android. */
  browsable: boolean;
  /** Optional eagerly-provided children. Most apps will leave this empty
   *  and supply children lazily via the resolver passed to `setBrowseTree`. */
  children?: BrowseNode[];
}

/**
 * Lazy resolver invoked when the dashboard expands a parent node. The
 * resolver is called in JS in response to a native `BrowseChildrenRequested`
 * event and must return the children for the given parent id.
 */
export type BrowseResolver = (parentId: string) => Promise<BrowseNode[]>;
