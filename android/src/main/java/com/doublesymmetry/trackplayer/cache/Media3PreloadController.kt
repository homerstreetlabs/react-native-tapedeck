// Apache License 2.0 — Modified 2026-05-11 for react-native-audio-player:
// new file. Adopts Media3 1.8.0's `DefaultPreloadManager`
// (`androidx.media3.exoplayer.source.preload`) so the preloading API
// (B3 follow-up) backs its events with real per-track buffer state and
// per-track cancellation instead of the previous "optimistic" emission
// + LoadControl-tuning pair. The LoadControl tuning in Buffer.kt is
// kept as the active-playback path; this preloader is additive and
// shares the same on-disk `SimpleCache` so any bytes it pulls are
// available to playback without a second fetch.

package com.doublesymmetry.trackplayer.cache

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.LoadControl
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.preload.DefaultPreloadManager
import androidx.media3.exoplayer.source.preload.PreloadException
import androidx.media3.exoplayer.source.preload.PreloadManagerListener
import androidx.media3.exoplayer.source.preload.TargetPreloadStatusControl
import androidx.media3.exoplayer.upstream.DefaultAllocator
import timber.log.Timber

/**
 * Thin wrapper over Media3 1.8.0's [DefaultPreloadManager] that exposes
 * the "preload track N" lifecycle to [com.doublesymmetry.trackplayer.service.MusicService].
 *
 * Architecture
 * ------------
 *  - One [DefaultPreloadManager] per service lifecycle. Built lazily on
 *    the first [preload] call (matches the previous behaviour: no native
 *    preload cost when the host never asks).
 *  - Reuses the same [MediaSource.Factory] that `kotlin-audio`'s
 *    `MediaFactory` builds — the host passes it in, so any bytes the
 *    preloader fetches land in the **shared** [SimpleCache] returned by
 *    [AudioCacheManager.getSimpleCache] (this is the C1 follow-up
 *    integration: playback consults the same cache, so a preloaded
 *    track plays without a second network round-trip).
 *  - The [TargetPreloadStatusControl] policy is **"prepare first 30 seconds
 *    of media"**. We pick the time-based target over a byte-based one
 *    because Media3's preload API expresses targets in microseconds
 *    natively, and 30 s is a sensible upper bound for "the user will
 *    perceive the next-track start as instant". The active-playback
 *    [DefaultLoadControl] (tuned in `Buffer.kt`) still owns the
 *    steady-state buffer window — this preloader only warms up the
 *    head of each upcoming track.
 *
 * Event surface
 * -------------
 * Callers provide a [Callbacks] instance. We invoke:
 *  - [Callbacks.onProgress] at ~10 Hz per active rank while preload is in
 *    flight, sourcing `bytesLoaded` from the shared [SimpleCache] (the
 *    cache key is `MediaItem.localConfiguration.customCacheKey` when set,
 *    falling back to the URI string). This is what makes our progress
 *    "byte-accurate" — we read the actual on-disk cache state.
 *  - [Callbacks.onCompleted] exactly once per rank when Media3 reports the
 *    target status reached.
 *  - [Callbacks.onFailed] exactly once per rank on a preload error.
 *
 * Cancellation
 * ------------
 * [cancel] removes a single rank from the preload manager; [cancelAll]
 * drains every active rank. Media3 retains the disk-cache contents by
 * default — only the in-flight HTTP fetch is aborted — which matches the
 * existing public JS contract ("Already-buffered data is retained").
 */
@OptIn(UnstableApi::class)
@MainThread
class Media3PreloadController(
    private val context: Context,
    private val mediaSourceFactory: MediaSource.Factory,
    private val callbacks: Callbacks,
) {
    interface Callbacks {
        fun onProgress(trackIndex: Int, bytesLoaded: Long, bytesTotal: Long?)
        fun onCompleted(trackIndex: Int)
        fun onFailed(trackIndex: Int, error: String?)
    }

    private val progressHandler = Handler(Looper.getMainLooper())
    private val active: MutableMap<Int, ActiveEntry> = mutableMapOf()
    private var preloadManager: DefaultPreloadManager? = null

    // Visible for testing: which ranks are currently registered with the
    // preload manager. Mirrors the keys of [active]; exposed so unit tests
    // can assert per-rank cancellation without reflecting into Media3.
    internal val activeRanks: Set<Int> get() = active.keys.toSet()

    private data class ActiveEntry(
        val mediaItem: MediaItem,
        val cacheKey: String,
        var lastEmittedBytes: Long = -1L,
        var completed: Boolean = false,
    )

    /**
     * Begin preloading [mediaItem] under [trackIndex]. The rank passed to
     * Media3 is the queue index itself — Media3 uses rank to prioritise
     * concurrent preloads (lower-magnitude distance from the active item
     * gets resourced first); the queue index naturally encodes that.
     *
     * Returns `false` if the rank was already registered (idempotent
     * no-op — matches the previous `preloadedIndices` semantics).
     */
    fun preload(trackIndex: Int, mediaItem: MediaItem): Boolean {
        if (active.containsKey(trackIndex)) return false
        val cacheKey = mediaItem.localConfiguration?.customCacheKey
            ?: mediaItem.localConfiguration?.uri?.toString()
            ?: return false
        val manager = ensureManager()
        active[trackIndex] = ActiveEntry(mediaItem, cacheKey)
        try {
            manager.add(mediaItem, trackIndex)
            manager.invalidate()
        } catch (t: Throwable) {
            // Media3's preload APIs are @UnstableApi; if anything goes
            // wrong wiring a source we surface it as a failed-preload so
            // the JS layer can react instead of silently dropping.
            active.remove(trackIndex)
            Timber.w(t, "Media3PreloadController.preload failed for index=%d", trackIndex)
            callbacks.onFailed(trackIndex, t.message ?: t.javaClass.simpleName)
            return false
        }
        scheduleProgressPoll()
        return true
    }

    /** Cancel preload for a single rank. Already-cached bytes are retained. */
    fun cancel(trackIndex: Int): Boolean {
        val entry = active.remove(trackIndex) ?: return false
        val manager = preloadManager ?: return false
        try {
            manager.remove(entry.mediaItem)
            manager.invalidate()
        } catch (t: Throwable) {
            Timber.w(t, "Media3PreloadController.cancel failed for index=%d", trackIndex)
        }
        return true
    }

    /** Cancel every active preload. Used by [Callbacks.onCompleted] callers
     * and the public `cancelPreload()` entrypoint. */
    fun cancelAll() {
        if (active.isEmpty()) return
        val manager = preloadManager
        val snapshot = active.toMap()
        active.clear()
        if (manager != null) {
            for ((_, entry) in snapshot) {
                try {
                    manager.remove(entry.mediaItem)
                } catch (t: Throwable) {
                    Timber.w(t, "Media3PreloadController.cancelAll: remove failed")
                }
            }
            try { manager.invalidate() } catch (_: Throwable) {}
        }
    }

    /** Tear down the underlying preload manager. Called from the service
     * `onDestroy()`. Safe to call when [preload] was never invoked. */
    fun release() {
        progressHandler.removeCallbacksAndMessages(null)
        active.clear()
        val manager = preloadManager ?: return
        try {
            manager.release()
        } catch (t: Throwable) {
            Timber.w(t, "Media3PreloadController.release: release failed")
        }
        preloadManager = null
    }

    // ---- internals -------------------------------------------------------

    private fun ensureManager(): DefaultPreloadManager {
        preloadManager?.let { return it }
        val renderersFactory = DefaultRenderersFactory(context)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_PREFER)
        val loadControl: LoadControl = DefaultLoadControl.Builder()
            .setAllocator(DefaultAllocator(true, C_DEFAULT_ALLOCATION_BYTES))
            .build()
        val listener = object : PreloadManagerListener {
            override fun onCompleted(mediaItem: MediaItem) {
                val index = findIndex(mediaItem) ?: return
                val entry = active[index] ?: return
                if (entry.completed) return
                entry.completed = true
                emitFinalProgress(index, entry)
                callbacks.onCompleted(index)
                // Leave the rank in [active] so a re-issued preload for the
                // same index is still treated as a no-op (matches previous
                // dedupe semantics across the service lifecycle).
            }

            override fun onError(exception: PreloadException) {
                // Media3 1.8.0's listener doesn't pass the failing
                // MediaItem to onError, so we can't pinpoint which rank
                // crashed. The active set is typically 1-2 items deep;
                // fail and clear every outstanding rank so subsequent
                // preloadNext calls can re-issue.
                val msg = exception.message ?: exception.javaClass.simpleName
                val indices = active.keys.toList()
                active.clear()
                for (i in indices) callbacks.onFailed(i, msg)
            }
        }
        val statusControl =
            TargetPreloadStatusControl<Int, DefaultPreloadManager.PreloadStatus> { _ ->
                // Same target for every rank: prepare the source up through
                // the 30-second mark. Media3 will skip work for ranks
                // already past the target on every `invalidate()`. The
                // `PreloadStatus` constructor is package-private in 1.8.0;
                // use the public factory `specifiedRangeLoaded(durationMs)`.
                DefaultPreloadManager.PreloadStatus.specifiedRangeLoaded(PRELOAD_DURATION_MS)
            }
        val manager = DefaultPreloadManager.Builder(context, statusControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .setRenderersFactory(renderersFactory)
            .setLoadControl(loadControl)
            .build()
        manager.addListener(listener)
        preloadManager = manager
        return manager
    }

    private fun findIndex(mediaItem: MediaItem): Int? {
        // Media3 keys sources by MediaItem identity for `add` / `remove`;
        // we keep our own index → MediaItem map and reverse-lookup here.
        for ((idx, entry) in active) {
            if (entry.mediaItem === mediaItem) return idx
            if (entry.mediaItem.mediaId == mediaItem.mediaId &&
                entry.mediaItem.localConfiguration?.uri == mediaItem.localConfiguration?.uri
            ) {
                return idx
            }
        }
        return null
    }

    /** Schedule the next ~100ms progress sample if any rank is still
     *  outstanding. The handler post is idempotent — multiple [preload]
     *  calls in the same tick coalesce. */
    private fun scheduleProgressPoll() {
        progressHandler.removeCallbacks(progressPoll)
        progressHandler.postDelayed(progressPoll, PROGRESS_POLL_INTERVAL_MS)
    }

    private val progressPoll = Runnable {
        emitProgressForAll()
        // Re-arm if anything is still in-flight (completed entries are
        // kept in `active` for dedupe but skipped here).
        val stillActive = active.values.any { !it.completed }
        if (stillActive) scheduleProgressPoll()
    }

    private fun emitProgressForAll() {
        val cache: SimpleCache? = AudioCacheManager.getSimpleCache()
        for ((index, entry) in active) {
            if (entry.completed) continue
            val (bytes, total) = readBytes(cache, entry)
            if (bytes != entry.lastEmittedBytes) {
                entry.lastEmittedBytes = bytes
                callbacks.onProgress(index, bytes, total)
            }
        }
    }

    private fun emitFinalProgress(index: Int, entry: ActiveEntry) {
        val (bytes, total) = readBytes(AudioCacheManager.getSimpleCache(), entry)
        // Always emit one final progress on completion so consumers that
        // only track the last "bytesLoaded" don't miss the tail bytes.
        callbacks.onProgress(index, bytes, total)
        entry.lastEmittedBytes = bytes
    }

    private fun readBytes(cache: SimpleCache?, entry: ActiveEntry): Pair<Long, Long?> {
        if (cache == null) {
            // No on-disk cache configured — we cannot report a byte total
            // until Media3 surfaces it. Fall through with 0 / null so the
            // progress event shape is still valid.
            return 0L to null
        }
        val bytes = try {
            cache.getCachedBytes(entry.cacheKey, 0L, Long.MAX_VALUE)
        } catch (_: Throwable) {
            0L
        }
        val total = try {
            val length = cache.getContentMetadata(entry.cacheKey).get("exo_len", -1L)
            if (length > 0L) length else null
        } catch (_: Throwable) {
            null
        }
        return bytes to total
    }

    companion object {
        /** 30 seconds in milliseconds — Media3's `STAGE_LOADED_FOR_DURATION_MS`
         *  takes a millisecond value. 30 s is the policy chosen for B3:
         *  enough head-room that a queued track skip is effectively
         *  instant, low enough that the disk-cache footprint of preloading
         *  one or two upcoming tracks is bounded (well under the default
         *  per-track ~1 MB for a 192 kbps stream). Exposed `internal` so
         *  the unit test below can assert the chosen policy without
         *  reflecting through Media3. */
        internal const val PRELOAD_DURATION_MS: Long = 30_000L

        // ~10 Hz progress emission per the B3 acceptance criteria.
        private const val PROGRESS_POLL_INTERVAL_MS: Long = 100L

        // Same allocation size as Media3's own DefaultLoadControl default
        // (64 KiB). Exposed as a constant for clarity.
        private const val C_DEFAULT_ALLOCATION_BYTES: Int = 64 * 1024
    }
}
