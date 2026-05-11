// Modified 2026-05-11 for react-native-audio-player: document the
// `"search:"` parentId convention used by D1b (Android Auto search-result
// browse tree) and surface the optional `query` argument on `BrowseResolver`.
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
 *
 * ## Search (D1b)
 *
 * Voice-search hand-offs from Android Auto (`MediaBrowserService.onSearch`)
 * are routed through the same plumbing. The native side builds a parentId
 * of the form `"search:" + query` and emits `BrowseChildrenRequested` with
 * that parentId. Resolvers that want to surface search results check for
 * the `"search:"` prefix and return matching nodes. The dashboard renders
 * the returned list in the search-results UI. Returning an empty list
 * surfaces a "no results" state — the dashboard does not hang.
 *
 * The convention is deliberately a string prefix rather than a separate
 * native method so that the same resolver function can handle both
 * static browse expansions and dynamic search queries without growing
 * the public TS API surface. The reserved prefix `"search:"` should not
 * be used as a static node id by host apps.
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
) => Promise<BrowseNode[]>;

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
}
