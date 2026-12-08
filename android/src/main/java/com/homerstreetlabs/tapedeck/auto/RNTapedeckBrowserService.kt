// Modified 2026-05-11 for react-native-tapedeck: D1b — `onSearch` now
// builds a `"search:" + query` parentId, emits `BrowseChildrenRequested`
// with the raw query alongside the parentId, and `result.sendResult(...)`s
// the JS-supplied search results so Android Auto's voice-search UI renders
// them in the dashboard. Pending search requests time out after
// `SEARCH_TIMEOUT_MS` with an empty list to avoid hung loading spinners.
// Static `onLoadChildren` requests now time out the same way, and the root id
// plus a bounded snapshot of the last answers survive process death (see
// BrowseStore).
package com.homerstreetlabs.tapedeck.auto

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.session.MediaSessionCompat
import androidx.media.MediaBrowserServiceCompat
import com.homerstreetlabs.tapedeck.module.MusicEvents
import com.homerstreetlabs.tapedeck.service.MusicService
import timber.log.Timber
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Android Auto foundation entry point for react-native-tapedeck.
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
 *
 * Persistence: the root id and a bounded snapshot of the last answer per
 * parent id are persisted by [BrowseStore]. After a process kill Android
 * Auto still gets a root from [onGetRoot], and lists are served from the
 * snapshot until JS registers its resolver again.
 *
 * Timeouts: every request to JS (browse and search) is answered after
 * [BROWSE_TIMEOUT_MS] at the latest, with the snapshot for that parent id
 * or an empty list. A late JS answer is not sent to Auto (the request is
 * already answered) but refreshes the cache and snapshot, and Auto is told
 * the list changed.
 *
 * Cold start (opt-in): with the `com.homerstreetlabs.tapedeck.AUTO_START_JS`
 * application meta-data set to true, a browser client asking for the root
 * while JS has not registered a tree binds [MusicService] (a plain bind,
 * never a foreground start) and asks it to start the headless playback
 * task, so the app's `registerPlaybackService` code runs and can call
 * `setupPlayer` / `setBrowseTree`.
 */
class RNTapedeckBrowserService : MediaBrowserServiceCompat() {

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

    /** Request id -> parent id for requests answered by the timeout, so a
     *  late JS answer can still refresh the cache and snapshot. Bounded by
     *  [MAX_TIMED_OUT_REQUESTS]. */
    private val timedOutRequests = ConcurrentHashMap<Int, String>()

    /** Parent ids Auto loaded during this service's lifetime. Notified via
     *  `notifyChildrenChanged` when JS registers or refreshes its tree, so
     *  lists served from the snapshot (or a stale cache) are re-requested. */
    private val loadedParents: MutableSet<String> =
        Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())

    /** Simple TTL cache of resolved children, keyed by parent id. */
    private val childrenCache = ConcurrentHashMap<String, CacheEntry>()

    /** Main-thread handler used to schedule the request-timeout fallback so
     *  the dashboard never hangs when JS fails to reply. */
    private val timeoutHandler = Handler(Looper.getMainLooper())

    private data class CacheEntry(
        val items: List<MediaBrowserCompat.MediaItem>,
        val expiresAtMs: Long,
    )

    /** Binding to [MusicService] made to start the headless JS task on a
     *  cold start. At most one per service lifetime; released in
     *  [onDestroy]. Main thread only. */
    private var jsStartConnection: ServiceConnection? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        Timber.d("RNTapedeckBrowserService onCreate")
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
        timedOutRequests.clear()
        loadedParents.clear()
        childrenCache.clear()
        jsStartConnection?.let { connection ->
            try {
                unbindService(connection)
            } catch (t: Throwable) {
                Timber.w(t, "Failed to unbind MusicService")
            }
        }
        jsStartConnection = null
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
        // Opt-in: wake JS so it can register its tree and answer requests.
        if (clientPackageName != packageName) maybeStartJs()
        // Fall back to the persisted root id: after a process kill the
        // in-memory one stays null until JS runs setBrowseTree again.
        val rootId = effectiveRootId(this)
        if (rootId == null) {
            // Browse tree disabled — return null to gracefully tell the
            // dashboard there is nothing to browse, per the contract of
            // `MediaBrowserServiceCompat#onGetRoot`.
            Timber.d("onGetRoot: no browse tree set; returning null")
            return null
        }
        return BrowserRoot(rootId, BrowseExtras.rootExtras(BrowseStore.rootChildrenStyle(this)))
    }

    override fun onLoadChildren(
        parentId: String,
        result: Result<List<MediaBrowserCompat.MediaItem>>
    ) {
        if (effectiveRootId(this) == null) {
            // Browse tree was cleared: reply with empty list immediately so
            // the dashboard renders an empty/disabled state.
            result.sendResult(emptyList())
            return
        }
        loadedParents.add(parentId)

        // Fast path: serve from cache when fresh.
        val now = System.currentTimeMillis()
        val cached = childrenCache[parentId]
        if (cached != null && cached.expiresAtMs > now) {
            result.sendResult(cached.items)
            return
        }
        // Drop stale entries lazily.
        if (cached != null) childrenCache.remove(parentId)

        // JS has not registered a resolver in this process yet (cold start
        // from Auto): answer from the snapshot right away instead of making
        // the driver wait for the timeout. When JS registers its tree,
        // `onBrowseRootRegistered` notifies Auto so the list is re-requested.
        if (currentRootId == null) {
            val snapshot = BrowseStore.snapshotFor(this, parentId)
            if (snapshot != null) {
                result.sendResult(snapshot)
                return
            }
        }

        // Slow path: detach and ask JS. The JS resolver-wrapper always
        // replies, but JS may not be running or attached at all, so the
        // request times out like a search does.
        result.detach()
        askJs(parentId, query = null, result = result)
    }

    /**
     * Register a pending request for [parentId], schedule its timeout and
     * emit `BrowseChildrenRequested`. The timeout answers with the snapshot
     * for [parentId] (never for searches) or an empty list.
     */
    private fun askJs(
        parentId: String,
        query: String?,
        result: Result<List<MediaBrowserCompat.MediaItem>>,
    ) {
        val requestId = nextRequestId.incrementAndGet()
        val timeoutRunnable = Runnable {
            val timedOut = pendingResults.remove(requestId) ?: return@Runnable
            Timber.w(
                "RNTapedeckBrowserService: request %d for %s timed out after %dms",
                requestId,
                timedOut.parentId,
                BROWSE_TIMEOUT_MS,
            )
            if (timedOutRequests.size >= MAX_TIMED_OUT_REQUESTS) timedOutRequests.clear()
            timedOutRequests[requestId] = timedOut.parentId
            // sendResult must be called or Auto will spin forever.
            val fallback = BrowseStore.snapshotFor(this, timedOut.parentId) ?: emptyList()
            timedOut.result.sendResult(fallback)
        }
        pendingResults[requestId] = PendingRequest(parentId, result, timeoutRunnable)
        timeoutHandler.postDelayed(timeoutRunnable, BROWSE_TIMEOUT_MS)
        emitBrowseChildrenRequested(parentId, requestId, query)
    }

    /**
     * Called by [com.homerstreetlabs.tapedeck.module.MusicModule.provideBrowseChildren]
     * when JS replies to a [BrowseChildrenRequested] event.
     */
    fun provideChildren(requestId: Int, items: List<MediaBrowserCompat.MediaItem>) {
        BrowseStore.rememberExtras(items)
        val pending = pendingResults.remove(requestId)
        if (pending == null) {
            // Unknown id (answered twice, or drained by clearBrowseTree) is
            // dropped. An answer that arrived after the timeout cannot reach
            // Auto any more, but it is fresher than what Auto was shown:
            // keep it and tell Auto the list changed so it asks again.
            val lateParentId = timedOutRequests.remove(requestId) ?: return
            if (currentRootId == null) return
            childrenCache[lateParentId] =
                CacheEntry(items, System.currentTimeMillis() + CACHE_TTL_MS)
            BrowseStore.storeSnapshot(this, lateParentId, items)
            if (!lateParentId.startsWith(SEARCH_PARENT_ID_PREFIX)) {
                notifyChildrenChangedSafely(lateParentId)
            }
            return
        }
        // Cancel the timeout (if any) so it doesn't fire after we've replied.
        pending.timeoutToken?.let(timeoutHandler::removeCallbacks)
        childrenCache[pending.parentId] =
            CacheEntry(items, System.currentTimeMillis() + CACHE_TTL_MS)
        // Search results are skipped by the store.
        BrowseStore.storeSnapshot(this, pending.parentId, items)
        pending.result.sendResult(items)
    }

    /**
     * JS registered (or re-registered) its browse tree. Drop
     * the in-memory cache, hand requests that were waiting for JS to the
     * new resolver, and tell Auto that every list it loaded may have
     * changed, so lists served from the snapshot or a stale cache are
     * requested again.
     */
    private fun onBrowseRootRegistered() {
        childrenCache.clear()
        timedOutRequests.clear()
        // Requests emitted before the resolver subscribed would never be
        // answered: emit them again. Their timeouts keep running.
        pendingResults.forEach { (requestId, pending) ->
            val query = if (pending.parentId.startsWith(SEARCH_PARENT_ID_PREFIX)) {
                pending.parentId.substring(SEARCH_PARENT_ID_PREFIX.length)
            } else {
                null
            }
            emitBrowseChildrenRequested(pending.parentId, requestId, query)
        }
        val pendingParents = pendingResults.values.map { it.parentId }.toSet()
        loadedParents
            .filter { it !in pendingParents && !it.startsWith(SEARCH_PARENT_ID_PREFIX) }
            .forEach { notifyChildrenChangedSafely(it) }
        attachSessionTokenIfReady()
    }

    private fun notifyChildrenChangedSafely(parentId: String) {
        try {
            notifyChildrenChanged(parentId)
        } catch (t: Throwable) {
            Timber.w(t, "notifyChildrenChanged(%s) failed", parentId)
        }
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
            Timber.d("RNTapedeckBrowserService: session token attached")
        } catch (t: Throwable) {
            Timber.w(t, "Failed to attach session token to browser service")
        }
    }

    /**
     * Opt-in cold-start support. When JS has not registered a browse tree
     * in this process and the app enabled [AUTO_START_JS_META_DATA], bind
     * [MusicService] and start its headless task. Binding is allowed from
     * the background and does not start a foreground service; it is the
     * same bind `setupPlayer` performs. `startPlaybackServiceTask` starts
     * the React instance if needed and runs the task at most once per
     * React context, so a later `setupPlayer` does not run it twice.
     */
    private fun maybeStartJs() {
        if (currentRootId != null || jsStartConnection != null) return
        if (!isAutoStartJsEnabled()) return
        val connection = object : ServiceConnection {
            override fun onServiceConnected(name: ComponentName?, binder: IBinder?) {
                val musicBinder = binder as? MusicService.MusicBinder ?: return
                if (currentRootId != null) return
                try {
                    musicBinder.service.startPlaybackServiceTask()
                    Timber.d("RNTapedeckBrowserService: started the playback service task")
                } catch (t: Throwable) {
                    Timber.w(t, "Failed to start the playback service task")
                }
            }

            override fun onServiceDisconnected(name: ComponentName?) {}
        }
        try {
            val bound = bindService(
                Intent(this, MusicService::class.java),
                connection,
                Context.BIND_AUTO_CREATE,
            )
            if (bound) {
                jsStartConnection = connection
            } else {
                // A failed bind still registers the connection.
                try {
                    unbindService(connection)
                } catch (ignored: Throwable) {
                    // Nothing was registered.
                }
            }
        } catch (t: Throwable) {
            Timber.w(t, "Failed to bind MusicService to start JS")
        }
    }

    private fun isAutoStartJsEnabled(): Boolean =
        try {
            @Suppress("DEPRECATION")
            val info = packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA)
            info.metaData?.getBoolean(AUTO_START_JS_META_DATA, false) ?: false
        } catch (t: Throwable) {
            false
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

        // 2. If no browse tree is registered in this process, we have no
        //    resolver to ask (a persisted root id alone cannot answer a
        //    search) — reply synchronously with an empty list so the
        //    dashboard shows a "no results" state instead of hanging.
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
        //    Search results are never in the snapshot, so a timeout answers
        //    with an empty list ("no results").
        result.detach()
        askJs(parentId, query, result)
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

        /** Timeout for any pending request to JS (browse or search). */
        internal const val BROWSE_TIMEOUT_MS = SEARCH_TIMEOUT_MS

        /** Cap on remembered timed-out request ids (late-answer handling). */
        private const val MAX_TIMED_OUT_REQUESTS = 32

        /** Application `<meta-data>` flag (boolean, default false) that lets
         *  a browser connection start the headless JS task on a cold start.
         *  Set by the Expo config plugin's `androidAuto.autoStartJs`. */
        const val AUTO_START_JS_META_DATA = "com.homerstreetlabs.tapedeck.AUTO_START_JS"

        /** Reserved prefix used to encode the voice-search query in a
         *  parentId. Mirrors the JS-side `BROWSE_SEARCH_PARENT_ID_PREFIX`
         *  constant in `src/interfaces/Browse.ts`. */
        internal const val SEARCH_PARENT_ID_PREFIX = "search:"

        @Volatile
        private var instance: RNTapedeckBrowserService? = null

        /** The root id supplied by JS via `setBrowseTree` in this process.
         *  Null when the tree has been cleared / never set, or after a
         *  process kill until JS registers it again; `onGetRoot` then falls
         *  back to the persisted root id (see [effectiveRootId]). Non-null
         *  also means a JS resolver is subscribed. */
        @Volatile
        var currentRootId: String? = null
            private set

        private val nextRequestId = AtomicInteger(0)

        /** In-memory root id, or the persisted one after a process kill. */
        fun effectiveRootId(context: Context): String? =
            currentRootId ?: BrowseStore.persistedRootId(context)

        /**
         * Called from `MusicModule.setBrowseTree` / `clearBrowseTree`.
         * Persists [rootId] (null clears the persisted root and snapshot)
         * and updates a running browser service.
         */
        fun setBrowseRoot(context: Context, rootId: String?) {
            BrowseStore.persistRootId(context, rootId)
            currentRootId = rootId
            val service = instance ?: return
            if (rootId == null) {
                service.invalidateCache()
                service.attachSessionTokenIfReady()
            } else {
                service.onBrowseRootRegistered()
            }
        }

        /**
         * In-memory update without persistence. A call with the current
         * value (MusicService does this once its session token exists) only
         * attaches the session token; it must not drop pending requests.
         */
        fun setRootId(rootId: String?) {
            if (rootId == currentRootId) {
                instance?.attachSessionTokenIfReady()
                return
            }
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
        fun nodesToMediaItems(
            context: Context,
            rawNodes: List<Bundle>,
        ): List<MediaBrowserCompat.MediaItem> {
            val rootStyle = BrowseStore.rootChildrenStyle(context)
            return rawNodes.mapNotNull { bundle -> nodeToMediaItem(bundle, rootStyle) }
        }

        fun nodeToMediaItem(
            bundle: Bundle,
            rootStyle: Map<String, String> = emptyMap(),
        ): MediaBrowserCompat.MediaItem? {
            val id = bundle.getString("id") ?: return null
            val title = bundle.getString("title") ?: id
            val subtitle = bundle.getString("subtitle")
            val iconUrl = bundle.getString("iconUrl")
            val playable = bundle.getBoolean("playable", false)
            val browsable = bundle.getBoolean("browsable", false)
            val extras = Bundle()
            bundle.getBundle("extras")?.let {
                try {
                    extras.putString(BrowseExtras.JSON_KEY, BrowseExtras.toJson(it).toString())
                } catch (t: Throwable) {
                    Timber.w(t, "Dropping extras of browse item %s that are not JSON", id)
                }
            }
            if (browsable) {
                BrowseExtras.putChildrenStyle(
                    extras,
                    BrowseExtras.childrenStyle(bundle.getBundle("childrenStyle")),
                    rootStyle,
                )
            }
            val description = MediaDescriptionCompat.Builder()
                .setMediaId(id)
                .setTitle(title)
                .apply { if (subtitle != null) setSubtitle(subtitle) }
                .apply {
                    if (iconUrl != null) {
                        setIconUri(android.net.Uri.parse(iconUrl))
                    }
                }
                .apply { if (!extras.isEmpty) setExtras(extras) }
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
