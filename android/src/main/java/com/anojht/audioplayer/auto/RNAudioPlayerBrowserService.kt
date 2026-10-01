// Modified 2026-05-11 for react-native-audio-player: D1b — `onSearch` now
// builds a `"search:" + query` parentId, emits `BrowseChildrenRequested`
// with the raw query alongside the parentId, and `result.sendResult(...)`s
// the JS-supplied search results so Android Auto's voice-search UI renders
// them in the dashboard. Pending search requests time out after
// `SEARCH_TIMEOUT_MS` with an empty list to avoid hung loading spinners.
// The static `onLoadChildren` browse path is byte-for-byte unchanged.
package com.anojht.audioplayer.auto

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.session.MediaSessionCompat
import androidx.media.MediaBrowserServiceCompat
import com.anojht.audioplayer.module.MusicEvents
import com.anojht.audioplayer.service.MusicService
import timber.log.Timber
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Android Auto foundation entry point for react-native-audio-player.
 *
 * This service intentionally does NOT own the player. Playback continues to
 * live in [MusicService] (a Media3 `MediaLibraryService`). This service is
 * a thin `MediaBrowserServiceCompat` that:
 *
 *   1. Publishes the browse tree supplied from JS via
 *      `TrackPlayer.setBrowseTree(rootId, resolver)`.
 *   2. Bridges native browse requests to JS via the
 *      `BrowseChildrenRequested` event and the `provideBrowseChildren` IPC
 *      method (see `src/NativeTrackPlayer.ts`).
 *   3. Forwards its session token to the existing [MusicService]
 *      `MediaSessionCompat` token so that Auto's playback controls bind to
 *      the same player and queue.
 *   4. Forwards voice-search hand-offs (`onSearch`) to JS, encoded as a
 *      `"search:" + query` parentId, and ships the resolver's reply back
 *      to Auto's search-results UI (D1b).
 *
 * Caching: child lists are cached for ~30 seconds keyed by parent id.
 * Auto users are intolerant of latency; without a cache, every scroll-back
 * would round-trip the JS bridge. The TTL is currently a constant; a future
 * PR (D1b) can expose this as a `setBrowseTree` option.
 *
 * Search results are also cached under the same `"search:" + query` key —
 * a head-unit user typing/dictating the same query twice in quick
 * succession hits the cache rather than re-roundtripping.
 */
class RNAudioPlayerBrowserService : MediaBrowserServiceCompat() {

    private data class PendingRequest(
        val parentId: String,
        val result: Result<List<MediaBrowserCompat.MediaItem>>,
        /** Token used to cancel the timeout when JS replies in time. */
        val timeoutToken: Runnable?,
    )

    /** Pending `onLoadChildren` / `onSearch` results keyed by request id,
     *  awaiting a reply from JS via [provideChildren]. */
    private val pendingResults = ConcurrentHashMap<Int, PendingRequest>()

    /** Last `BrowseRefreshRequested` emission per client package
     *  (elapsedRealtime ms), used to coalesce reconnect bursts. */
    private val lastRefreshByPackage = ConcurrentHashMap<String, Long>()

    /** Simple TTL cache of resolved children, keyed by parent id. */
    private val childrenCache = ConcurrentHashMap<String, CacheEntry>()

    /** Main-thread handler used to schedule the search-timeout fallback so
     *  the dashboard never hangs when JS fails to reply. The static browse
     *  path doesn't use this — it has its own cache + invalidation hook. */
    private val timeoutHandler = Handler(Looper.getMainLooper())

    private data class CacheEntry(
        val items: List<MediaBrowserCompat.MediaItem>,
        val expiresAtMs: Long,
    )

    override fun onCreate() {
        super.onCreate()
        instance = this
        Timber.d("RNAudioPlayerBrowserService onCreate")
        // Try to forward the MusicService MediaSession token so playback
        // controls from Auto land on the existing player. If the service
        // hasn't been created yet (cold start from Auto), we set the token
        // lazily once the host JS finishes `setupPlayer`.
        attachSessionTokenIfReady()
    }

    override fun onDestroy() {
        super.onDestroy()
        if (instance === this) instance = null
        // Cancel any pending timeouts before clearing — otherwise a delayed
        // Runnable could fire after the service is destroyed and try to send
        // results on a stale Result instance.
        pendingResults.values.forEach { it.timeoutToken?.let(timeoutHandler::removeCallbacks) }
        pendingResults.clear()
        childrenCache.clear()
    }

    override fun onGetRoot(
        clientPackageName: String,
        clientUid: Int,
        rootHints: Bundle?
    ): BrowserRoot? {
        // A browser client (Android Auto, a media controller app) is starting
        // to browse: tell JS so it can refresh its browse content. Fired even
        // when no tree is set yet, so a running app can respond by calling
        // setBrowseTree.
        emitBrowseRefreshRequested(clientPackageName)
        val rootId = currentRootId
        if (rootId == null) {
            // Browse tree disabled — return null to gracefully tell the
            // dashboard there is nothing to browse, per the contract of
            // `MediaBrowserServiceCompat#onGetRoot`.
            Timber.d("onGetRoot: no browse tree set; returning null")
            return null
        }
        return BrowserRoot(rootId, null)
    }

    override fun onLoadChildren(
        parentId: String,
        result: Result<List<MediaBrowserCompat.MediaItem>>
    ) {
        if (currentRootId == null) {
            // Browse tree was cleared: reply with empty list immediately so
            // the dashboard renders an empty/disabled state.
            result.sendResult(emptyList())
            return
        }

        // Fast path: serve from cache when fresh.
        val now = System.currentTimeMillis()
        val cached = childrenCache[parentId]
        if (cached != null && cached.expiresAtMs > now) {
            result.sendResult(cached.items)
            return
        }
        // Drop stale entries lazily.
        if (cached != null) childrenCache.remove(parentId)

        // Slow path: detach and ask JS.
        result.detach()
        val requestId = nextRequestId.incrementAndGet()
        // No timeout for static browse — the resolver-wrapper in JS always
        // replies (even on resolver error) so this path has a guaranteed
        // response. `invalidateCache()` drains pending results on tree
        // clear, which is the only documented way to abandon a request.
        pendingResults[requestId] = PendingRequest(parentId, result, null)
        emitBrowseChildrenRequested(parentId, requestId, query = null)
    }

    /**
     * Called by [com.anojht.audioplayer.module.MusicModule.provideBrowseChildren]
     * when JS replies to a [BrowseChildrenRequested] event.
     */
    fun provideChildren(requestId: Int, items: List<MediaBrowserCompat.MediaItem>) {
        val pending = pendingResults.remove(requestId) ?: return
        // Cancel the timeout (if any) so it doesn't fire after we've replied.
        pending.timeoutToken?.let(timeoutHandler::removeCallbacks)
        childrenCache[pending.parentId] =
            CacheEntry(items, System.currentTimeMillis() + CACHE_TTL_MS)
        pending.result.sendResult(items)
    }

    /**
     * Drop any cached children. Called when JS replaces or clears the
     * browse tree so that Auto sees fresh data.
     */
    fun invalidateCache() {
        childrenCache.clear()
        // Drain any pending results — when the tree is cleared we don't
        // expect JS to reply, so flush them with an empty list to avoid
        // stuck loading spinners on the head unit.
        val drained = pendingResults.values.toList()
        pendingResults.clear()
        drained.forEach {
            it.timeoutToken?.let(timeoutHandler::removeCallbacks)
            it.result.sendResult(emptyList())
        }
    }

    /**
     * Best-effort: link our session token to MusicService's MediaSession so
     * Android Auto playback transport controls reach the existing player.
     */
    fun attachSessionTokenIfReady() {
        if (sessionToken != null) return
        val token = MusicService.compatSessionToken ?: return
        try {
            setSessionToken(token)
            Timber.d("RNAudioPlayerBrowserService: session token attached")
        } catch (t: Throwable) {
            Timber.w(t, "Failed to attach session token to browser service")
        }
    }

    /**
     * Emit `BrowseRefreshRequested` for a new browser connection.
     * `onGetRoot` runs once per `MediaBrowser.connect()`, so this already
     * fires once per connection; the per-package window additionally
     * coalesces the reconnect bursts some head units produce. Our own
     * package is skipped: it is not a car surface.
     */
    private fun emitBrowseRefreshRequested(clientPackageName: String) {
        if (clientPackageName == packageName) return
        val now = SystemClock.elapsedRealtime()
        val last = lastRefreshByPackage[clientPackageName]
        if (last != null && now - last < REFRESH_DEBOUNCE_MS) return
        lastRefreshByPackage[clientPackageName] = now
        val intent = Intent(MusicEvents.EVENT_INTENT)
        val data = Bundle().apply {
            putString("platform", "android")
            putString("package", clientPackageName)
        }
        intent.putExtra("event", MusicEvents.BROWSE_REFRESH_REQUESTED)
        intent.putExtra("data", data)
        intent.setPackage(applicationContext.packageName)
        sendBroadcast(intent)
    }

    private fun emitBrowseChildrenRequested(
        parentId: String,
        requestId: Int,
        query: String?,
    ) {
        val intent = Intent(MusicEvents.EVENT_INTENT)
        val data = Bundle().apply {
            putString("parentId", parentId)
            // RN bridge marshals numbers as doubles on the JS side anyway.
            putDouble("requestId", requestId.toDouble())
            if (query != null) putString("query", query)
        }
        intent.putExtra("event", MusicEvents.BROWSE_CHILDREN_REQUESTED)
        intent.putExtra("data", data)
        intent.setPackage(applicationContext.packageName)
        sendBroadcast(intent)
    }

    // ------------------------------------------------------------------
    // Voice-search / play-from-search routing.
    //
    // D1a accepted the search hand-off and routed it to the existing
    // `RemotePlaySearch` event so consumer apps could react with playback.
    // D1b additionally builds a search-result browse tree: we encode the
    // query in a `"search:" + query` parentId, emit `BrowseChildrenRequested`
    // through the same plumbing as the static browse tree, and ship the
    // resolver's reply back to Auto via `result.sendResult(...)`. The
    // `RemotePlaySearch` event continues to fire in parallel so consumers
    // that already handle search by triggering playback don't regress.
    // ------------------------------------------------------------------
    override fun onSearch(query: String, extras: Bundle?, result: Result<List<MediaBrowserCompat.MediaItem>>) {
        // 1. Keep the existing `RemotePlaySearch` event firing — consumers
        //    that already handle voice-search via that channel should keep
        //    working unchanged.
        val playSearchIntent = Intent(MusicEvents.EVENT_INTENT)
        playSearchIntent.putExtra("event", MusicEvents.BUTTON_PLAY_FROM_SEARCH)
        playSearchIntent.putExtra("data", Bundle().apply { putString("query", query) })
        playSearchIntent.setPackage(applicationContext.packageName)
        sendBroadcast(playSearchIntent)

        // 2. If no browse tree is registered, we have no resolver to ask —
        //    reply synchronously with an empty list so the dashboard shows
        //    a "no results" state instead of hanging.
        if (currentRootId == null) {
            result.sendResult(emptyList())
            return
        }

        val parentId = SEARCH_PARENT_ID_PREFIX + query

        // 3. Cache hit: serve immediately. Same TTL as the static browse
        //    cache — head-unit users who re-dictate the same query within
        //    the TTL window pay no JS round-trip.
        val now = System.currentTimeMillis()
        val cached = childrenCache[parentId]
        if (cached != null && cached.expiresAtMs > now) {
            result.sendResult(cached.items)
            return
        }
        if (cached != null) childrenCache.remove(parentId)

        // 4. Slow path: detach, schedule a timeout fallback, and ask JS.
        result.detach()
        val requestId = nextRequestId.incrementAndGet()
        val timeoutRunnable = Runnable {
            val timedOut = pendingResults.remove(requestId) ?: return@Runnable
            Timber.w(
                "RNAudioPlayerBrowserService: search request %d timed out after %dms",
                requestId,
                SEARCH_TIMEOUT_MS,
            )
            // sendResult must be called or Auto will spin forever — an empty
            // list surfaces a "no results" state.
            timedOut.result.sendResult(emptyList())
        }
        pendingResults[requestId] = PendingRequest(parentId, result, timeoutRunnable)
        timeoutHandler.postDelayed(timeoutRunnable, SEARCH_TIMEOUT_MS)
        emitBrowseChildrenRequested(parentId, requestId, query)
    }

    companion object {
        private const val CACHE_TTL_MS = 30_000L

        /** Window in which repeated browser connections from the same
         *  package produce a single `BrowseRefreshRequested` event. */
        private const val REFRESH_DEBOUNCE_MS = 2_000L

        /** Default timeout for a pending search request. Auto users tolerate
         *  ~3-5s; we give JS 10s to account for cold-start of the resolver
         *  callback (network fetch, etc.) and then fall back to an empty
         *  result rather than hang the dashboard. */
        internal const val SEARCH_TIMEOUT_MS = 10_000L

        /** Reserved prefix used to encode the voice-search query in a
         *  parentId. Mirrors the JS-side `BROWSE_SEARCH_PARENT_ID_PREFIX`
         *  constant in `src/interfaces/Browse.ts`. */
        internal const val SEARCH_PARENT_ID_PREFIX = "search:"

        @Volatile
        private var instance: RNAudioPlayerBrowserService? = null

        /** The root id supplied by JS via `setBrowseTree`. Null when the
         *  tree has been cleared / never set; in that case `onGetRoot`
         *  returns null and Auto will not show this app as browsable. */
        @Volatile
        var currentRootId: String? = null
            private set

        private val nextRequestId = AtomicInteger(0)

        fun setRootId(rootId: String?) {
            currentRootId = rootId
            instance?.invalidateCache()
            // Best-effort: if Auto already connected and the player just
            // came up, try to bind the session token now.
            instance?.attachSessionTokenIfReady()
        }

        /**
         * Convert a list of generic `MediaItem`-like bundles delivered from
         * JS (see `BrowseNode` in `src/interfaces/Browse.ts`) into legacy
         * `MediaBrowserCompat.MediaItem`s suitable for
         * `MediaBrowserServiceCompat`.
         */
        fun nodesToMediaItems(rawNodes: List<Bundle>): List<MediaBrowserCompat.MediaItem> {
            return rawNodes.mapNotNull { bundle -> nodeToMediaItem(bundle) }
        }

        fun nodeToMediaItem(bundle: Bundle): MediaBrowserCompat.MediaItem? {
            val id = bundle.getString("id") ?: return null
            val title = bundle.getString("title") ?: id
            val subtitle = bundle.getString("subtitle")
            val iconUrl = bundle.getString("iconUrl")
            val playable = bundle.getBoolean("playable", false)
            val browsable = bundle.getBoolean("browsable", false)
            val description = MediaDescriptionCompat.Builder()
                .setMediaId(id)
                .setTitle(title)
                .apply { if (subtitle != null) setSubtitle(subtitle) }
                .apply {
                    if (iconUrl != null) {
                        setIconUri(android.net.Uri.parse(iconUrl))
                    }
                }
                .build()
            var flags = 0
            if (playable) flags = flags or MediaBrowserCompat.MediaItem.FLAG_PLAYABLE
            if (browsable) flags = flags or MediaBrowserCompat.MediaItem.FLAG_BROWSABLE
            // If neither flag set, default to playable so the item is at
            // least selectable rather than invisible.
            if (flags == 0) flags = MediaBrowserCompat.MediaItem.FLAG_PLAYABLE
            return MediaBrowserCompat.MediaItem(description, flags)
        }

        fun deliverChildren(requestId: Int, items: List<MediaBrowserCompat.MediaItem>) {
            instance?.provideChildren(requestId, items)
        }
    }
}
