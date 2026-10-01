/**
 * Configuration for the disk-backed audio cache.
 *
 * The cache stores HTTP responses for streamed tracks so re-plays don't
 * re-download. Eviction is LRU when the on-disk total exceeds `maxBytes`.
 *
 * @see docs/design/audio-cache.md
 */
export interface AudioCacheConfig {
  /**
   * Hard cap on total bytes used by the cache on disk. The LRU evictor will
   * remove least-recently-used entries until usage is below this cap.
   */
  maxBytes: number;

  /**
   * Optional cap on the number of distinct items in the cache.
   *
   * Note: not enforced by every native backend (Android's
   * `LeastRecentlyUsedCacheEvictor` is byte-based only). Treat this as a hint;
   * `maxBytes` is the authoritative cap.
   */
  maxItems?: number;

  /**
   * Override the default storage location.
   *
   * Defaults:
   * - iOS: `Library/Caches/RNAudioPlayer/audio/`
   * - Android: `context.cacheDir + "/react-native-audio-player/audio"`
   *
   * Most apps should leave this unset.
   */
  directory?: string;

  /**
   * Optional hook to convert a track URL into a stable cache key.
   *
   * Useful for apps with rotating signed URLs, where the same content is
   * served from a different URL on each play. Return a stable identifier
   * (e.g. an opaque content hash, or the path component without the query
   * string). Return value must be a non-empty string.
   *
   * If omitted, the cache is keyed by the full URL (default behaviour).
   *
   * IMPORTANT: this function is **applied JS-side** before each call to
   * native (`prefetch`, `evictFromCache`). TurboModule cannot serialize a
   * JS function across the bridge, so the transform runs in the JS thread
   * and the resulting key is passed to native. `prefetch` still downloads
   * from the original URL; only the cache entry uses the key. The same
   * transform is applied to track URLs at playback time (see the design
   * doc for the playback-path strategy).
   */
  cacheKeyTransform?: (url: string) => string;
}

/**
 * Snapshot of the audio cache at a point in time.
 *
 * Counters semantics:
 * - `hits` / `misses` count **requests** at the cache layer (one increment
 *   per played/prefetched URL), NOT byte-level cache lookups inside the
 *   native data source. This is intentional: per-byte counters change so
 *   fast they aren't useful for product UI.
 * - Counters reset to zero on `clearCache()`.
 */
export interface CacheStats {
  bytesUsed: number;
  itemCount: number;
  hits: number;
  misses: number;
}
