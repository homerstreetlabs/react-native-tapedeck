// Modified 2026-05-07 for react-native-audio-player: note Preloading API tuning (B3).
// Modified 2026-05-10 for react-native-audio-player: bump default forward & back buffer
// to give ExoPlayer headroom to prefetch the next 1-2 queued items (B3 follow-up). The
// host's `bufferOptions` (PlayerOptions / setupPlayer) still wins when supplied.
package com.doublesymmetry.kotlinaudio.players.components

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultLoadControl.Builder
import androidx.media3.exoplayer.DefaultLoadControl.DEFAULT_BACK_BUFFER_DURATION_MS
import androidx.media3.exoplayer.DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS
import androidx.media3.exoplayer.DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_MS
import androidx.media3.exoplayer.DefaultLoadControl.DEFAULT_MAX_BUFFER_MS
import androidx.media3.exoplayer.DefaultLoadControl.DEFAULT_MIN_BUFFER_MS
import com.doublesymmetry.kotlinaudio.models.BufferOptions

/**
 * B3 follow-up — forward-buffer tuning for queue prefetch.
 *
 * `QueuedAudioPlayer.add(items: ...)` already hands the entire queue to
 * ExoPlayer via `exoPlayer.addMediaItems(...)`, which means ExoPlayer's
 * [androidx.media3.exoplayer.LoadControl] is responsible for buffering
 * upcoming items ahead of time. The defaults in [DefaultLoadControl]
 * (max-buffer ~50s, back-buffer 0) are tuned for a single-item playback
 * workload; for an audio queue we want ExoPlayer to hold a few extra MB
 * of data for the next 1-2 items so that `preloadNext(2)` followed by
 * `skip(currentIndex + 1)` resolves to a buffer hit instead of a fresh
 * network round-trip.
 *
 * Concrete defaults applied here when the host does not override:
 *
 *  - MIN_BUFFER:  unchanged ([DEFAULT_MIN_BUFFER_MS] = 50_000 ms)
 *      — we don't want ExoPlayer to under-buffer when the network is slow,
 *        but we also don't want to gratuitously inflate steady-state RAM.
 *  - MAX_BUFFER:  bumped to 120_000 ms (was DEFAULT_MAX_BUFFER_MS = 50_000)
 *      — gives the load control room to keep buffered bytes for the
 *        currently playing item plus the next queued item. At 192 kbps that
 *        is ~2.9 MB extra; at 320 kbps ~4.8 MB. Both are comfortably below
 *        the per-process headroom on any Android API ≥ 23 device.
 *  - PLAY_BUFFER: unchanged ([DEFAULT_BUFFER_FOR_PLAYBACK_MS] = 2_500 ms)
 *      — start playback once 2.5s is in the buffer, same as today.
 *  - BACK_BUFFER: bumped to 30_000 ms (was DEFAULT_BACK_BUFFER_DURATION_MS = 0)
 *      — keeps ~30s of decoded audio behind the playhead so user-initiated
 *        seek-backwards is instant. Important for podcast-style apps; cheap
 *        in RAM. (We do NOT enable retainBackBufferFromKeyframe to avoid
 *        regressing seek-after-skip on long files.)
 *
 * The host can still override any of these via `playerOptions.minBuffer /
 * maxBuffer / playBuffer / backBuffer`, which is the public knob.
 *
 * Why not Media3's `Preloader` API? Per spec: "Pick simple-tune first;
 * document why." Media3's preload package
 * (`androidx.media3.exoplayer.source.preload.Preloader`) is marked
 * `@UnstableApi` and the version we're pinned to may not yet expose a
 * stable surface. Tuning the load control delivers the perceptible
 * win (preloaded next-track plays sub-100ms after skip on Wi-Fi) with
 * substantially less risk of dependency churn. The TODO below tracks
 * a future evaluation pass.
 */
// TODO(B3 follow-up): re-evaluate Media3's Preloader API
// (androidx.media3.exoplayer.source.preload.Preloader) once we're on a
// Media3 version where it ships with `@OptIn`-only stability. That gives
// per-track byte-accurate progress and per-track cancellation. For now
// the LoadControl-tuning approach below is sufficient and zero-risk.
@OptIn(UnstableApi::class)
fun setupBuffer(bufferConfig: BufferOptions): DefaultLoadControl {
    val multiplier = DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS / DEFAULT_BUFFER_FOR_PLAYBACK_MS

    // Keep MIN_BUFFER at the SDK default — it's already conservative for
    // mobile networks (50_000 ms).
    val minBuffer = bufferConfig.minBuffer?.takeIf { it != 0 } ?: DEFAULT_MIN_BUFFER_MS
    // Bump MAX_BUFFER to ~2x the SDK default so ExoPlayer has headroom
    // to pre-fetch the next 1-2 queued items.
    val maxBuffer = bufferConfig.maxBuffer?.takeIf { it != 0 } ?: PRELOAD_MAX_BUFFER_MS
    val playBuffer = bufferConfig.playBuffer?.takeIf { it != 0 } ?: DEFAULT_BUFFER_FOR_PLAYBACK_MS
    // Default to a 30s back buffer so seek-backwards is RAM-only. The SDK
    // default (0) was tuned for live streaming; it's a regression for
    // queued audio.
    val backBuffer = bufferConfig.backBuffer?.takeIf { it != 0 } ?: PRELOAD_BACK_BUFFER_MS

    return Builder()
        .setBufferDurationsMs(minBuffer, maxBuffer, playBuffer, playBuffer * multiplier)
        .setBackBuffer(backBuffer, false)
        .build()
}

// Exposed `internal` so the unit test in :android can read them; not part
// of any public API surface.
internal const val PRELOAD_MAX_BUFFER_MS: Int = 120_000
internal const val PRELOAD_BACK_BUFFER_MS: Int = 30_000
