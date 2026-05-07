/**
 * Emitted from native when a connected dashboard (Android Auto / CarPlay)
 * asks for the children of a browse-tree node.
 *
 * The wrapper installed by `setBrowseTree` listens for this event, calls the
 * supplied resolver, and replies via the internal `provideBrowseChildren`
 * native method. Most apps do not need to handle this event directly — it is
 * exposed for advanced integrations that want to bypass the resolver
 * wrapper (e.g. to multiplex multiple browse trees).
 */
export interface BrowseChildrenRequestedEvent {
  /** Identifier of the parent node whose children were requested. The empty
   *  string or the configured root id indicates a request for the root. */
  parentId: string;
  /** Monotonic request id. Pass back through `provideBrowseChildren` so the
   *  native side can correlate the reply with the right pending request. */
  requestId: number;
}
