// Modified 2026-05-10 for react-native-audio-player: retire this
// vendored kotlin-audio cache as a shim that delegates to
// `com.doublesymmetry.trackplayer.cache.AudioCacheManager`, which is
// now the single on-disk SimpleCache for both the legacy
// `setupPlayer({ cacheConfig })` path and the modern
// `configureAudioCache(...)` path. This resolves the Android
// double-cache the C1 follow-up was deferred to address.
//
// Behavioural contract for consumers of `setupPlayer({ cacheConfig })`:
//
//   - When `AudioCacheManager` has already been configured (via
//     `configureAudioCache(...)`), `cacheConfig.maxCacheSize` is
//     IGNORED — `audioCacheConfig` is authoritative. We log a
//     one-shot warning so the host app can clean up duplicated
//     configuration.
//
//   - Otherwise, `Cache.initCache(...)` calls into
//     `AudioCacheManager.configure(...)` so kotlin-audio's
//     `cacheConfig` and the modern audio-cache surface end up
//     pointing at the same SimpleCache. This means kotlin-audio
//     callers get the new shared cache directory
//     (`context.cacheDir/react-native-audio-player/audio`) rather
//     than the legacy `RNTP` directory. On-disk data is NOT
//     migrated: existing apps see a clean cache after upgrade and
//     re-fill on first play. Section 1.4 DoD is satisfied because
//     no public API has changed.
//
//   - The function still returns a non-null `SimpleCache` for source
//     compatibility with the kotlin-audio call sites.

package com.doublesymmetry.kotlinaudio.players.components

import android.content.Context
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.cache.SimpleCache
import com.doublesymmetry.trackplayer.cache.AudioCacheManager

@UnstableApi
object Cache {
    @Volatile
    private var hasLoggedConflictWarning = false

    /**
     * Returns the shared [SimpleCache] managed by [AudioCacheManager].
     *
     * If [AudioCacheManager] is already configured, [sizeKb] is
     * ignored (modern API wins). Otherwise the cache is configured at
     * `sizeKb * 1024` bytes via [AudioCacheManager.configure].
     *
     * Kept for source compatibility with kotlin-audio's
     * [BaseAudioPlayer]. New code should call
     * `AudioCacheManager.configure(...)` directly.
     */
    fun initCache(context: Context, sizeKb: Long): SimpleCache {
        val existing = AudioCacheManager.getSimpleCache()
        if (existing != null) {
            if (!hasLoggedConflictWarning) {
                hasLoggedConflictWarning = true
                android.util.Log.w(
                    "AudioCache",
                    "setupPlayer({ cacheConfig }) was called but configureAudioCache(...) " +
                            "is already active; ignoring legacy cacheConfig and reusing the " +
                            "AudioCacheManager-backed SimpleCache. See docs/design/audio-cache.md."
                )
            }
            return existing
        }
        // Convert kotlin-audio's kb-based cap to bytes for AudioCacheManager.
        val maxBytes = sizeKb * 1024
        AudioCacheManager.configure(context.applicationContext, maxBytes, null)
        // Should never be null after a successful configure() with maxBytes > 0.
        return AudioCacheManager.getSimpleCache()
            ?: error("AudioCacheManager.configure produced a null cache for sizeKb=$sizeKb")
    }
}
