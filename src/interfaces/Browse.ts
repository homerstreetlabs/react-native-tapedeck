// Modified 2026-05-11 for react-native-audio-player: document the
// `"search:"` parentId convention used by D1b (Android Auto search-result
// browse tree) and surface the optional `query` argument on `BrowseResolver`.
/**
 * Browse tree types for in-car media surfaces (Android Auto, CarPlay).
 *
 * The shape is intentionally cross-platform: it is consumed by the Android
 * `MediaBrowserService` (Android Auto) and by the iOS CarPlay scene
 * delegate (`CPListItem` mapping).
 *
 * The native side never holds the resolver — the resolver function lives in
 * JS only. When a host (Android Auto, CarPlay) asks for the children of a
 * given parent id, the native side emits the `BrowseChildrenRequested`
 * event; JS responds via the internal `provideBrowseChildren` IPC method.
 * See `setBrowseTree` in `trackPlayer.ts` for the wrapper around this dance.
 *
 * Search convention (D1b Android Auto / D2b CarPlay):
 * when the user types a query into the dashboard's search UI (Android
 * Auto's voice/search or CarPlay's `CPSearchTemplate`), the native side
 * emits the same `BrowseChildrenRequested` event with a synthetic
 * `parentId` of the shape `"search:<query>"`. The JS resolver pattern
 * is therefore:
 *
 *   ```ts
 *   await setBrowseTree(rootId, async (parentId) => {
 *     if (parentId.startsWith('search:')) {
 *       const query = parentId.slice('search:'.length);
 *       return runSearch(query);
 *     }
 *     return resolveBrowse(parentId);
 *   });
 *   ```
 *
 * Using `parentId.startsWith('search:')` rather than a separate event
 * gives both surfaces a single hand-off shape and avoids fanning out the
 * resolver signature. The reserved prefix `"search:"` should not be used
 * as a static node id by host apps. Returning an empty list surfaces a
 * "no results" state — the dashboard does not hang.
 */
/**
 * How a car screen lays out the children of a folder. Folders and playable
 * items are styled separately, so a folder can show its sub-folders as a
 * list and its tracks as a grid of artwork.
 *
 * Android Auto only. CarPlay ignores it. A kind left out uses the car's
 * default, which is a list.
 */
export interface BrowseChildrenStyle {
  /** Layout of children that are folders. */
  browsable?: 'list' | 'grid';
  /** Layout of children that are playable. */
  playable?: 'list' | 'grid';
}

/** Options of {@link setBrowseTree}. */
export interface BrowseTreeOptions {
  /** Layout of the root's children. See {@link BrowseChildrenStyle}. */
  childrenStyle?: BrowseChildrenStyle;
}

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
  /** Layout of this folder's children. Ignored on a node that is not
   *  browsable. See {@link BrowseChildrenStyle}. */
  childrenStyle?: BrowseChildrenStyle;
  /**
   * App-defined metadata to carry with this browse item. When a
   * playable item is tapped from CarPlay or Android Auto, `extras`
   * is included in the `RemotePlayId` event payload so the host app
   * can load the corresponding track with full context (playlist
   * source, section, analytics tags, etc.) without a separate lookup.
   *
   * Same semantics as {@link Track.extras}: values must be
   * JSON-serialisable, and the object round-trips through native
   * serialisation unchanged.
   */
  extras?: import('./Json').JsonObject;
}

/**
 * What a {@link BrowseResolver} returns in place of children when a list
 * has none to show and the driver should be told why.
 *
 * - `empty`: the list has no items, for example because nobody is signed
 *   in. CarPlay removes the rows it was showing, closes lists opened from
 *   them and shows the message. The message is also what CarPlay shows
 *   for this list on the next launch until the resolver answers again.
 * - `unavailable`: the items could not be loaded this time. CarPlay keeps
 *   the rows it already shows. A list with no rows gets the rows of the
 *   last good answer, or the message when there is none.
 *
 * Returning `[]` keeps its meaning: CarPlay leaves the list as it is.
 *
 * CarPlay only. Android Auto has no per-list message, so there both kinds
 * behave like `[]`.
 */
export interface BrowseMessage {
  kind: 'empty' | 'unavailable';
  /** Short line shown in the middle of the list. */
  title: string;
  /** Optional second line under the title. */
  subtitle?: string;
}

/**
 * Reserved prefix used to encode voice-search queries inside a `parentId`
 * passed to a {@link BrowseResolver}. Exported so host apps can compare
 * against it without hard-coding the literal. See the "Search (D1b)"
 * section of this file's top-level doc comment.
 */
export const BROWSE_SEARCH_PARENT_ID_PREFIX = 'search:';

/**
 * Lazy resolver invoked when the dashboard expands a parent node. The
 * resolver is called in JS in response to a native `BrowseChildrenRequested`
 * event and must return the children for the given parent id.
 *
 * For voice-search requests (Android Auto, D1b), `parentId` is the
 * encoded form `"search:" + query`, and the same query is also passed as
 * the optional second argument for convenience. The two are equivalent —
 * use whichever feels more natural at the call site.
 */
export type BrowseResolver = (
  parentId: string,
  query?: string
) => Promise<BrowseNode[] | BrowseMessage>;

/**
 * Result of `TrackPlayer.getBrowseTreeInfo()`: what native has persisted
 * from the last `setBrowseTree` call, which is what Android Auto / CarPlay
 * are served before JS registers its resolver in this launch.
 */
export interface BrowseTreeInfo {
  /** True when a root id is persisted (or registered in this launch). */
  hasPersistedTree: boolean;
  /** The persisted root id, when there is one. */
  rootId?: string;
  /** How many times `setBrowseTree` has published this root id, counted
   *  across launches. Starts again at 1 when the root id changes. */
  publishCount?: number;
}

/**
 * Top-level tab descriptor for the CarPlay root template (D2a).
 *
 * When a non-empty array is passed to `TrackPlayer.setCarPlayTabs(...)`, the
 * scene delegate switches the root template from a single `CPListTemplate`
 * to a `CPTabBarTemplate` with one nested list per tab. Each tab's children
 * are resolved lazily via the same `BrowseResolver` registered with
 * `setBrowseTree(...)` — the tab's `id` is passed to the resolver as the
 * `parentId`.
 *
 * Pass `[]` (or never call this method) to use the single-list root.
 *
 * iOS only. The Android side rejects this call so apps can write
 * cross-platform code that simply omits the call when targeting Android.
 */
export interface CarPlayTab {
  /** Stable identifier for this tab. Used as the `parentId` argument to
   *  the resolver passed to `setBrowseTree(...)`. */
  id: string;
  /** Human-readable title shown on the tab. */
  title: string;
  /**
   * Optional resource asset name (e.g. `"tab_music"`) bundled with the
   * host app's iOS asset catalog. The scene delegate looks the asset up
   * via `UIImage(named:)` and ignores the prop on resolution failure.
   */
  iconAsset?: string;
  /**
   * D2b: when `true`, the scene delegate adds a "Search" nav-bar button
   * to this tab's list template. Tapping it pushes a `CPSearchTemplate`
   * whose typed queries are forwarded to the JS resolver via the shared
   * `parentId = "search:<query>"` convention (see the comment at the
   * top of this file).
   *
   * Defaults to `false`. Omit on Android — the field is iOS-only and the
   * Android side rejects `setCarPlayTabs` outright.
   */
  searchTemplate?: boolean;
}
