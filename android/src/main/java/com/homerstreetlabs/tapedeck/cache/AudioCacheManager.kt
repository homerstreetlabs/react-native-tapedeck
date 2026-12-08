// Modified 2026-05-10 for react-native-tapedeck: expose the
// underlying `SimpleCache` to kotlin-audio's `MediaFactory` (Android
// double-cache reconciliation, C1 follow-up). `AudioCacheManager` is
// now the single source of truth for the on-disk audio cache. The
// legacy `com.homerstreetlabs.kotlinaudio.players.components.Cache`
// shim delegates here so consumers calling
// `setupPlayer({ cacheConfig: { maxCacheSize } })` and
// `configureAudioCache({ maxBytes })` end up sharing one
// `SimpleCache` instance.

package com.homerstreetlabs.tapedeck.cache

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import java.io.File
import java.io.InterruptedIOException
import java.util.concurrent.atomic.AtomicInteger

/**
 * Thin wrapper over ExoPlayer's [SimpleCache] that exposes the audio-cache
 * lifecycle to the React Native module.
 *
 * Storage: `context.cacheDir/react-native-audio-player/audio` by default.
 *
 * Hit/miss counters are request-scoped (one increment per `prefetch` call,
 * one increment per stream that goes through [enableCaching]). See
 * `docs/design/audio-cache.md` for full semantics.
 */
@OptIn(UnstableApi::class)
object AudioCacheManager {

    // The folder keeps the library's earlier name so an upgrade finds the
    // audio it already cached.
    private const val DEFAULT_SUBDIR = "react-native-audio-player/audio"
    private const val PREFS_NAME = "com.homerstreetlabs.tapedeck.cache"
    private const val KEY_DIRECTORIES = "directories"

    @Volatile private var simpleCache: SimpleCache? = null
    @Volatile private var directory: File? = null
    // Last directory a cache was opened on in this process. Unlike
    // [directory] it survives [disable], so [clear] can still find it.
    @Volatile private var lastDirectory: File? = null
    @Volatile private var maxBytes: Long = 0

    private val hits = AtomicInteger(0)
    private val misses = AtomicInteger(0)

    private var hasLoggedHlsWarning = false

    val isEnabled: Boolean get() = simpleCache != null

    /**
     * Underlying [SimpleCache] used for both prefetch and playback-path
     * caching, or `null` when the cache is disabled. Exposed so
     * kotlin-audio's `MediaFactory` can share the same cache instance
     * (Android double-cache reconciliation — C1 follow-up).
     */
    fun getSimpleCache(): SimpleCache? = simpleCache

    /**
     * Build a [DataSource.Factory] backed by a [CacheDataSource] when
     * the cache is enabled; returns `upstreamFactory` unchanged
     * otherwise. Used by `MediaFactory.enableCaching` to route playback
     * bytes through the cache. Sibling of [cacheDataSourceFactory] which
     * takes an explicit `DefaultHttpDataSource.Factory`.
     */
    fun wrap(upstreamFactory: DataSource.Factory): DataSource.Factory {
        val cache = simpleCache ?: return upstreamFactory
        return CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(upstreamFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    }

    /**
     * Configure (or reconfigure) the cache. Pass `maxBytes <= 0` to disable.
     * Existing entries are retained where possible; if `maxBytes` is smaller
     * than current usage, the LRU evictor will trim on next write.
     */
    @Synchronized
    fun configure(context: Context, maxBytes: Long, directoryPath: String?) {
        if (maxBytes <= 0L) {
            disableInternal()
            return
        }
        // If the directory hasn't changed and we already have a cache, just
        // swap the size (best-effort: SimpleCache doesn't support live resize,
        // so we recreate the cache).
        val newDir = if (directoryPath.isNullOrEmpty()) {
            File(context.cacheDir, DEFAULT_SUBDIR)
        } else {
            File(directoryPath)
        }
        newDir.mkdirs()

        if (simpleCache != null) {
            // Release the existing cache before opening a new one — SimpleCache
            // will throw if two instances point at the same directory.
            try { simpleCache?.release() } catch (_: Exception) {}
            simpleCache = null
        }

        val evictor = LeastRecentlyUsedCacheEvictor(maxBytes)
        val db = StandaloneDatabaseProvider(context)
        simpleCache = SimpleCache(newDir, evictor, db)
        directory = newDir
        lastDirectory = newDir
        this.maxBytes = maxBytes
        if (!directoryPath.isNullOrEmpty()) {
            setConfiguredDirectories(context, configuredDirectories(context) + newDir)
        }
    }

    @Synchronized
    fun disable() {
        disableInternal()
    }

    private fun disableInternal() {
        try { simpleCache?.release() } catch (_: Exception) {}
        simpleCache = null
        directory = null
        maxBytes = 0
        hits.set(0)
        misses.set(0)
    }

    /** Wrap an upstream factory in a CacheDataSource if caching is enabled. */
    fun cacheDataSourceFactory(upstreamFactory: DefaultHttpDataSource.Factory): androidx.media3.datasource.DataSource.Factory {
        val cache = simpleCache ?: return upstreamFactory
        return CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(upstreamFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
    }

    /**
     * Synchronously fetch a URL into the cache. Runs on whatever thread the
     * caller invokes from — the React module dispatches off the JS thread.
     *
     * The bytes are downloaded from [url] and stored under [cacheKey], the
     * key playback looks them up by. They differ when the app configures a
     * `cacheKeyTransform`, for example to strip a rotating token: the token
     * must stay on the request, and must not end up in the key.
     *
     * A response without a known length (a live stream such as Icecast)
     * is cancelled as soon as the first bytes arrive, its partial entry is
     * removed, and this throws, rather than downloading without end.
     */
    fun prefetch(url: String, cacheKey: String) {
        val cache = simpleCache ?: return
        val uri = Uri.parse(url)
        if (isStreamingManifest(uri)) {
            warnHlsOnce()
            return
        }
        val dataSpec = DataSpec.Builder()
            .setUri(uri)
            .setKey(cacheKey)
            .build()

        // Was it already cached?
        val cachedSpans = cache.getCachedSpans(cacheKey)
        if (cachedSpans.isNotEmpty()) {
            hits.incrementAndGet()
            return
        }
        misses.incrementAndGet()

        val factory = CacheDataSource.Factory()
            .setCache(cache)
            .setUpstreamDataSourceFactory(DefaultHttpDataSource.Factory())

        var unknownLength = false
        lateinit var writer: CacheWriter
        writer = CacheWriter(
            factory.createDataSource(),
            dataSpec,
            null
        ) { requestLength, _, newBytesCached ->
            // The first report comes before the server has answered, when
            // the length is always unknown. Once bytes arrive, a known
            // Content-Length has already been applied, so a length that is
            // still unknown means the response did not declare one.
            if (newBytesCached > 0 && requestLength == C.LENGTH_UNSET.toLong() && !unknownLength) {
                unknownLength = true
                writer.cancel()
            }
        }
        try {
            writer.cache()
        } catch (e: InterruptedIOException) {
            if (!unknownLength) throw e
        }
        if (unknownLength) {
            cache.removeResource(cacheKey)
            throw IllegalStateException(
                "The response has no Content-Length, which usually means a live stream. Live streams cannot be prefetched."
            )
        }
    }

    fun evict(url: String) {
        val cache = simpleCache ?: return
        cache.removeResource(url)
    }

    /**
     * Remove every cached entry. When the cache is open in this process its
     * entries are removed through it. Every other cache directory this app
     * has used is deleted along with its index: the default one and each
     * custom directory configured in this or an earlier launch. So files
     * from an earlier launch do not survive a clear, even one made before
     * configureAudioCache in this launch.
     *
     * Shares the lock with [configure] / [disable] so a cache cannot be
     * opened on a directory while it is being deleted. Does disk I/O; call
     * it off the main thread.
     */
    @Synchronized
    fun clear(context: Context) {
        val cache = simpleCache
        if (cache != null) {
            for (key in cache.keys.toList()) {
                cache.removeResource(key)
            }
        }
        val appContext = context.applicationContext
        val dirs = linkedSetOf(File(appContext.cacheDir, DEFAULT_SUBDIR))
        lastDirectory?.let { dirs.add(it) }
        dirs.addAll(configuredDirectories(appContext))
        if (cache != null) directory?.let { dirs.remove(it) }
        val db = StandaloneDatabaseProvider(appContext)
        try {
            for (dir in dirs) {
                SimpleCache.delete(dir, db)
            }
        } finally {
            db.close()
        }
        setConfiguredDirectories(appContext, listOfNotNull(directory.takeIf { cache != null }))
        hits.set(0)
        misses.set(0)
    }

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    /** Custom directories configured in this or an earlier launch and
     *  not cleared since. */
    private fun configuredDirectories(context: Context): List<File> =
        try {
            prefs(context).getStringSet(KEY_DIRECTORIES, null).orEmpty().map(::File)
        } catch (t: Throwable) {
            emptyList()
        }

    private fun setConfiguredDirectories(context: Context, dirs: Collection<File>) {
        try {
            prefs(context).edit()
                .putStringSet(KEY_DIRECTORIES, dirs.map { it.absolutePath }.toSet())
                .apply()
        } catch (_: Throwable) {
        }
    }

    fun stats(): Map<String, Any> {
        val cache = simpleCache
        val bytes = cache?.cacheSpace ?: 0L
        val items = cache?.keys?.size ?: 0
        return mapOf(
            "bytesUsed" to bytes,
            "itemCount" to items,
            "hits" to hits.get(),
            "misses" to misses.get()
        )
    }

    fun recordHit() { hits.incrementAndGet() }
    fun recordMiss() { misses.incrementAndGet() }

    private fun isStreamingManifest(uri: Uri): Boolean {
        val path = uri.path?.lowercase() ?: return false
        return path.endsWith(".m3u8") || path.endsWith(".mpd")
    }

    private fun warnHlsOnce() {
        if (hasLoggedHlsWarning) return
        hasLoggedHlsWarning = true
        android.util.Log.w(
            "AudioCacheManager",
            "HLS / DASH URLs bypass prefetch in v1. Playback caching is still handled per-segment by ExoPlayer."
        )
    }
}
