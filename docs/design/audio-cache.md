# Audio Cache — Design Doc (v1)

Status: **draft, awaiting reviewer sign-off**
Owner: feature C1 (`IMPLEMENTATION_PLAN.md` §4.C1)
Last updated: 2026-05-07

This document describes the disk-backed audio cache shipped behind the
`TrackPlayer.configureAudioCache(...)` family of APIs.

> **Reviewer focus.** Two decisions need explicit sign-off before merging the
> implementation that lands in this PR:
>
> 1. **Cache-key strategy** — URL-keyed by default with an optional JS-side
>    `cacheKeyTransform` hook (§ Cache key strategy).
> 2. **HLS / DASH out of scope for v1** (§ HLS / DASH).

---

## 1. Goals

- Cache HTTP responses for streamed progressive audio (mp3, m4a, etc.) to disk
  so re-plays don't re-download.
- Provide a configurable size cap with LRU eviction.
- Surface a small, exhaustive TS API: configure, prefetch, evict-one, clear,
  stats.
- Survive app restarts (cache persists across launches).
- Honour OS conventions: be storable in a system-purgeable cache directory
  (`Library/Caches` on iOS, `cacheDir` on Android) so the OS can reclaim space
  under disk pressure without us crashing.

## 2. Non-goals (v1)

These were enumerated in `IMPLEMENTATION_PLAN.md` §4.C1 and are intentionally
**out of scope** here:

- DRM-aware caching (FairPlay / Widevine).
- Persistent download manager (cache is best-effort, not durable; see
  "Failure modes" below).
- Encrypted-at-rest cache.
- Background downloads (`URLSession` background config, Android
  `WorkManager`).
- Partial-cache resume on app kill (we may lose an in-flight write — see
  failure modes).
- HLS / DASH (chunk-based formats — see § HLS / DASH).

If any of these become important, write a separate spec entry.

## 3. Cache key strategy

### Default: URL-keyed

By default we hash the **full URL** (including query string) and use that as
the cache key. This is the simplest and safest default; it's also what
ExoPlayer's `CacheDataSource` does out of the box.

### Problem: rotating signed URLs

Apps that serve audio via signed/expiring URLs (S3 pre-signed, CloudFront
signed cookies, etc.) regenerate a new URL every play. With URL-keyed caching,
the first play caches under URL-A, the second play looks up URL-B, misses,
and re-downloads. Cache hit rate collapses to ~0% in this regime.

### Solution: optional JS-side transform

`AudioCacheConfig.cacheKeyTransform?: (url: string) => string` lets the host
app convert a URL into a stable content key before it's used for cache
lookup.

The transform runs **JS-side** because TurboModules cannot serialize a JS
function across the bridge. We apply it in `src/trackPlayer.ts` before every
call to native (`prefetch`, `evictFromCache`). `evictFromCache` sends only
the key. `prefetch` sends both the original URL and the key: native
downloads from the URL and stores the bytes under the key. (The key is
usually not fetchable — a transform that strips a signature produces a URL
the server rejects.) The preloader uses the track's `cacheKey` too, so
bytes warmed by `preloadNext` are found again at playback.

**Worked example — consumer app's signed URL pattern:**

```ts
TrackPlayer.configureAudioCache({
  maxBytes: 500 * 1024 * 1024,
  cacheKeyTransform: (url) => {
    // https://cdn.podapp.io/audio/abc123.mp3?Expires=...&Signature=...
    //                                ^^^^^^ stable content id
    const u = new URL(url);
    return u.pathname; // "/audio/abc123.mp3"
  },
});
```

### Open question (load-bearing for native implementation)

The transform must also be applied at **playback time** for cache hits to
work, not just at `prefetch`/`evict` time. Two implementation options:

- **Option A — JS pre-resolves the playback URL.** Apps using a transform
  must additionally arrange for the track's URL to already be the stable
  key when handed to `add()`. We accept the URL on the player wire as the
  stable key and let native fetch from the original signed URL via a
  separate `originalUrl` field. This keeps native-side dumb, but burdens
  the host app.

- **Option B — propagate the transform's output as a separate cache-key
  field on the Track.** Add an optional `Track.cacheKey?: string`. JS
  computes it on `add()` / `load()` if a transform is configured; native
  uses it as the cache key while still issuing the network fetch against
  the original URL.

This PR implements **Option B** for the prefetch/evict path (the JS layer
in `trackPlayer.ts` resolves the key before crossing the bridge). The
playback-path wiring (Track.cacheKey) is a small follow-up that doesn't
change the public API surface of this PR. Reviewers: please confirm Option B
is the right direction; if not we can pivot to Option A in a follow-up
without touching the API shipped here.

**Update (C1 follow-up, 2026-05-10).** The playback-path wiring has now
landed. `resolveTrackAssets` in `trackPlayer.ts` computes the stable
cache key alongside the URL whenever a `cacheKeyTransform` is configured
and ships it as a `cacheKey` field on the track. Both natives consume
it:

- **iOS:** `Track.cacheKey` is read by `CachePlaybackController`, which
  installs an `AVAssetResourceLoaderDelegate` keyed by `cacheKey`
  (falling back to the URL when absent).
- **Android:** `Track.cacheKey` is threaded through
  `AudioItemOptions.cacheKey` into Media3's
  `MediaItem.Builder.setCustomCacheKey`, so the shared
  `CacheDataSource` keys spans by `cacheKey` regardless of URL rotation.

Default URL keying is unchanged when no transform is configured.

### Android double-cache reconciliation (C1 follow-up)

Two SimpleCache surfaces existed in this repo at C1 landing time:

1. `com.homerstreetlabs.kotlinaudio.players.components.Cache` — the
   vendored kotlin-audio cache, configured via
   `setupPlayer({ cacheConfig: { maxCacheSize } })`. Lived at
   `cacheDir/RNTP`.
2. `com.homerstreetlabs.tapedeck.cache.AudioCacheManager` — the
   modern audio-cache backing the public `configureAudioCache(...)` API.
   Lives at `cacheDir/react-native-audio-player/audio`.

The follow-up reconciles them: `Cache.initCache(context, sizeKb)` is now
a thin shim over `AudioCacheManager`. Consumers calling
`setupPlayer({ cacheConfig })` keep working but their bytes land in the
shared `AudioCacheManager` directory. Precedence when both APIs are
called: `audioCacheConfig` wins; a one-shot warning is logged so the
host app can clean up. **No on-disk migration is performed.** Existing
apps see a clean cache after upgrade and re-fill on first play.

## 4. HLS / DASH (out of scope for v1)

HLS (`.m3u8`) and DASH (`.mpd`) are chunk-based: a manifest references many
small media segments. Caching them properly means caching the manifest plus
each segment, with awareness of bitrate selection and segment expiry.

- **Android:** ExoPlayer's `CacheDataSource` already handles this for HLS /
  DASH automatically once the upstream factory is wrapped. We get this for
  free, so on Android we cache HLS/DASH the same way as progressive audio.
- **iOS:** `AVAssetResourceLoaderDelegate` for HLS is significantly more
  complex (handling the manifest, segment requests, encryption keys via
  `AVContentKeySession`, and bandwidth adaptation). Apple's
  `AssetPersistenceManager` sample is the reference; doing it correctly is
  weeks of work and easy to get subtly wrong.
  
  **For v1 on iOS we explicitly bypass the cache for HLS/DASH URLs.** A
  one-time warning is logged. The asset is still played (via the standard
  `AVURLAsset` path); it just isn't cached. Apps that need HLS caching on
  iOS should track v2 of this feature.

Detection is by the track's declared `type` (`hls` / `dash` /
`smoothstreaming`) first, then by extension: `.m3u8` / `.m3u` → HLS
bypass; `.mpd` → DASH bypass. Anything else goes through the resource
loader delegate.

### Responses the cache can't serve (iOS)

The URL is only a hint. The resource loader also checks the upstream
response before any of its body reaches AVFoundation:

| Response | Behaviour |
|---|---|
| Non-2xx status | Every pending loading request fails with an `AudioCache` error whose code is the HTTP status. Nothing is cached; a later request retries. |
| Playlist / manifest MIME (`application/vnd.apple.mpegurl`, `application/x-mpegurl`, `audio/mpegurl`, `application/dash+xml`, …) | Not servable through the cache. During playback the item is replaced with a plain, uncached one and the key is skipped for the rest of the session. A preload of it fails (`preload-failed`). |
| No `Content-Length` (Icecast / Shoutcast live streams, chunked responses) | Same as a manifest: completeness can't be verified, so it is never cached, and playback falls back to an uncached item. |

The fallback costs one extra request. Declaring the track's `type`
(`hls` / `dash`) or `isLiveStream: true` skips the cache path up front.

`prefetch(url)` applies the same checks as soon as the response headers
arrive, before downloading the body: a non-2xx status, a playlist MIME
type or a missing `Content-Length` cancels the request and the promise
rejects with `prefetch_failed` and a message naming the reason. (So
prefetching an Icecast URL fails immediately instead of downloading
forever.) A body that ends before its `Content-Length` also rejects, and
nothing is cached. URLs that look like a manifest by extension still
resolve without fetching anything, as before.

On Android, `prefetch(url)` rejects with `prefetch_failed` when the
response has no `Content-Length`. The download is cancelled as soon as its
first bytes arrive, and the partial entry is removed. A non-2xx status
also rejects. Android does not check the MIME type.

### Only complete downloads are committed (iOS)

Bytes are staged in a `<uuid>.part` file next to the cache entries and
served to AVPlayer from there, so memory use doesn't grow with the asset.
The staged file is moved into the cache only when the body delivered
exactly the response's `Content-Length`. Each loading request is finished
as soon as its own byte range has been delivered.

A download can stop part-way: the connection closes early, or stays open
and delivers nothing for 10 seconds. The player then plays what it has. When
it runs out, the item is replaced with a plain, uncached one at the same
position, and the partial file is deleted. The next play of the track tries
the cache again. An error before the response arrives still fails the item.

## 5. Eviction policy

LRU. On every commit (i.e. when a write completes and we know the new total
size), if `bytesUsed > maxBytes` we delete least-recently-used entries until
under the cap.

- **iOS:** maintain a sidecar manifest (`manifest.json`) mapping cache-key
  → `{ size, mtime }`. `mtime` is updated on every read (cache hit) and
  every write. Eviction sorts by `mtime` ascending and unlinks until under
  cap.
- **Android:** ExoPlayer's `LeastRecentlyUsedCacheEvictor(maxBytes)` does
  this automatically.

`maxItems` (when set) is enforced on iOS in the same eviction pass. On
Android it is a hint — the built-in evictor is byte-based and we don't
override it.

## 6. Storage location

| Platform | Path |
|---|---|
| iOS | `Library/Caches/RNAudioPlayer/audio/` |
| Android | `context.cacheDir + "/react-native-audio-player/audio"` |

Both are system-purgeable. iOS may purge `Library/Caches` under disk
pressure; Android may clear `cacheDir` similarly. The cache is correct in
the face of this — see "Failure modes."

`AudioCacheConfig.directory` overrides both. Most apps shouldn't set it;
it's there for tests and debugging.

## 7. Failure modes

| Failure | Behaviour |
|---|---|
| Disk full mid-write | iOS: the bytes staged so far move to memory and the partial file is deleted. Playback continues; the entry is not cached. |
| Download ends early, errors or hangs | iOS: playback continues without the cache from the same position once the downloaded audio runs out. The partial file is deleted and nothing is committed. |
| App killed mid-write | The partial file is left on disk. On a later `configureAudioCache`, the reconciler deletes `.part` files older than an hour. (iOS only — Android's `SimpleCache` handles this internally via its own ledger.) |
| OS purge of `Library/Caches` | iOS-only. The manifest reconciler sees missing files on next launch and rebuilds an empty manifest. No crash. |
| Manifest corrupt on launch | iOS-only. Treat as cold cache; rename the corrupt manifest to `manifest.json.bak` and start fresh. |
| `clearCache()` called during write | Pending write completes against a temp file; the final `rename` to the cache dir fails silently after the dir is gone. Caller is supposed to wait for `clearCache()` to resolve before issuing more writes. |
| Eviction races a read | iOS: a read holds an open file handle; eviction unlinks the file, but the open handle continues to read until close. Android: `SimpleCache` synchronizes internally. |

## 8. Statistics semantics

`CacheStats { bytesUsed, itemCount, hits, misses }`.

- `bytesUsed` — sum of file sizes in the cache directory. Re-computed by
  scanning the manifest (iOS) or `SimpleCache.getCacheSpace()` (Android).
- `itemCount` — number of entries in the manifest (iOS) /
  `SimpleCache.getKeys().size` (Android).
- `hits` — incremented once when a request (a load() / play() / prefetch()
  call) is served entirely from cache.
- `misses` — incremented once when a request requires any network fetch
  (full miss, or partial range miss).
- Reset to zero on `clearCache()`.

We deliberately do NOT count per-byte / per-chunk hits because:
1. The numbers are huge and not useful for product UI.
2. Implementations differ (iOS counts ranges, Android counts chunks),
   making cross-platform comparison meaningless.

## 9. Public TS API

(Mirrors `src/interfaces/AudioCache.ts` and `src/trackPlayer.ts`.)

```ts
export interface AudioCacheConfig {
  maxBytes: number;
  maxItems?: number;
  directory?: string;
  cacheKeyTransform?: (url: string) => string;
}

export interface CacheStats {
  bytesUsed: number;
  itemCount: number;
  hits: number;
  misses: number;
}

TrackPlayer.configureAudioCache(config: AudioCacheConfig | null): Promise<void>;
TrackPlayer.prefetch(url: string): Promise<void>;
TrackPlayer.evictFromCache(url: string): Promise<void>;
TrackPlayer.clearCache(): Promise<void>;
TrackPlayer.getCacheStats(): Promise<CacheStats>;
```
