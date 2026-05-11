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
 * resolver signature.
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
