package com.doublesymmetry.trackplayer.auto

import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.session.MediaSessionCompat
import androidx.media.MediaBrowserServiceCompat
import com.doublesymmetry.trackplayer.module.MusicEvents
import com.doublesymmetry.trackplayer.service.MusicService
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
 *
 * Caching: child lists are cached for ~30 seconds keyed by parent id.
 * Auto users are intolerant of latency; without a cache, every scroll-back
 * would round-trip the JS bridge. The TTL is currently a constant; a future
 * PR (D1b) can expose this as a `setBrowseTree` option.
 */
class RNAudioPlayerBrowserService : MediaBrowserServiceCompat() {

    private data class PendingRequest(
        val parentId: String,
        val result: Result<List<MediaBrowserCompat.MediaItem>>,
    )

    /** Pending `onLoadChildren` results keyed by request id, awaiting a
     *  reply from JS via [provideChildren]. */
    private val pendingResults = ConcurrentHashMap<Int, PendingRequest>()

    /** Simple TTL cache of resolved children, keyed by parent id. */
    private val childrenCache = ConcurrentHashMap<String, CacheEntry>()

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
        pendingResults.clear()
        childrenCache.clear()
    }

    override fun onGetRoot(
        clientPackageName: String,
        clientUid: Int,
        rootHints: Bundle?
    ): BrowserRoot? {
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
        pendingResults[requestId] = PendingRequest(parentId, result)
        emitBrowseChildrenRequested(parentId, requestId)
    }

    /**
     * Called by [com.doublesymmetry.trackplayer.module.MusicModule.provideBrowseChildren]
     * when JS replies to a [BrowseChildrenRequested] event.
     */
    fun provideChildren(requestId: Int, items: List<MediaBrowserCompat.MediaItem>) {
        val pending = pendingResults.remove(requestId) ?: return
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
        drained.forEach { it.result.sendResult(emptyList()) }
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

    private fun emitBrowseChildrenRequested(parentId: String, requestId: Int) {
        val intent = Intent(MusicEvents.EVENT_INTENT)
        val data = Bundle().apply {
            putString("parentId", parentId)
            // RN bridge marshals numbers as doubles on the JS side anyway.
            putDouble("requestId", requestId.toDouble())
        }
        intent.putExtra("event", MusicEvents.BROWSE_CHILDREN_REQUESTED)
        intent.putExtra("data", data)
        intent.setPackage(applicationContext.packageName)
        sendBroadcast(intent)
    }

    // ------------------------------------------------------------------
    // Voice-search / play-from-search routing.
    //
    // D1a accepts the search hand-off and routes it to the existing
    // `RemotePlaySearch` event so consumer apps can react. D1b will harden
    // this with structured query extras and a no-results UX.
    // ------------------------------------------------------------------
    override fun onSearch(query: String, extras: Bundle?, result: Result<List<MediaBrowserCompat.MediaItem>>) {
        // Forward as a remote-play-search event; we don't have results to
        // return synchronously (TODO D1b: add a search-result browse tree).
        val intent = Intent(MusicEvents.EVENT_INTENT)
        intent.putExtra("event", MusicEvents.BUTTON_PLAY_FROM_SEARCH)
        intent.putExtra("data", Bundle().apply { putString("query", query) })
        intent.setPackage(applicationContext.packageName)
        sendBroadcast(intent)
        result.sendResult(emptyList())
    }

    companion object {
        private const val CACHE_TTL_MS = 30_000L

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
