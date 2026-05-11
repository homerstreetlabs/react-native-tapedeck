// Modified 2026-05-11 for react-native-audio-player: add optional `query`
// field for D1b — search-result browse requests reuse this event with a
// `"search:"`-prefixed `parentId`; the `query` field is the raw user-supplied
// search string (already URL-decoded) so resolvers don't have to re-parse it
// out of the parentId. See `src/interfaces/Browse.ts` for the convention.
/**
 * Emitted from native when a connected dashboard (Android Auto / CarPlay)
 * asks for the children of a browse-tree node.
 *
 * The wrapper installed by `setBrowseTree` listens for this event, calls the
 * supplied resolver, and replies via the internal `provideBrowseChildren`
 * native method. Most apps do not need to handle this event directly — it is
 * exposed for advanced integrations that want to bypass the resolver
 * wrapper (e.g. to multiplex multiple browse trees).
 *
 * D1b adds search support: when the dashboard issues a voice-search
 * (`onSearch` on Android Auto), the native side emits this same event with
 * a `parentId` formed as `"search:" + query` and the `query` field set to
 * the raw user-supplied search string. Resolvers that want to expose
 * search results either inspect `parentId.startsWith("search:")` or use
 * the `query` field directly — the two are equivalent.
 */
export interface BrowseChildrenRequestedEvent {
  /** Identifier of the parent node whose children were requested. The empty
   *  string or the configured root id indicates a request for the root.
   *  For voice-search requests (D1b), this is `"search:" + query`. */
  parentId: string;
  /** Monotonic request id. Pass back through `provideBrowseChildren` so the
   *  native side can correlate the reply with the right pending request. */
  requestId: number;
  /** Raw search query, only present for `"search:"`-prefixed parentIds
   *  (Android Auto voice-search hand-off, D1b). Undefined for static
   *  browse-tree expansions. Equivalent to the substring after the
   *  `"search:"` prefix in `parentId`, exposed separately so resolvers
   *  don't have to re-parse it. */
  query?: string;
}
