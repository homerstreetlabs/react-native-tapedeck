// Modified 2026-05-10 for react-native-tapedeck: add optional
// `cacheKey` on `AudioItemOptions` and drive it into Media3's
// `setCustomCacheKey` on the produced `MediaItem` so the playback
// path's `CacheDataSource` keys cache spans by the stable JS-side
// `cacheKeyTransform` output (C1 follow-up).

package com.homerstreetlabs.kotlinaudio.models

import android.net.Uri
import android.os.Bundle
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata

open class AudioItem(
    open var audioUrl: String,
    open val type: MediaType = MediaType.DEFAULT,
    open var artist: String? = null,
    open var title: String? = null,
    open var albumTitle: String? = null,
    open val artwork: String? = null,
    open val duration: Long? = null,
    open val options: AudioItemOptions? = null,
    open val mediaId: String? = null
) {
    fun toMediaItem(): MediaItem {
        val extras = Bundle().apply {
            options?.headers?.let {
                putSerializable("headers", HashMap(it))
            }
            options?.userAgent?.let {
                putString("user-agent", it)
            }
            options?.resourceId?.let {
                putInt("resource-id", it)
            }
            options?.cacheKey?.let {
                putString("cache-key", it)
            }
            if (options?.isLiveStream == true) {
                putBoolean("is-live-stream", true)
            }
            putString("type", type.toString())
            putString("uri", audioUrl)
        }
        val mediaMetadata = MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(albumTitle)
            .setArtworkUri(artwork?.let(Uri::parse))
            .setExtras(extras)
            .build()
        val builder = MediaItem.Builder()
            .setMediaId(mediaId ?: audioUrl)
            .setUri(audioUrl)
            .setMediaMetadata(mediaMetadata)
            .setTag(this)
        // C1 follow-up: when a stable cache key is supplied, drive
        // it into Media3's `customCacheKey` so the `CacheDataSource`
        // looks up cached spans under the stable key rather than the
        // (potentially rotating) URL. Falls back to URI-based keying
        // when null.
        //
        // IMPORTANT: only progressive (single-file) sources may carry a
        // custom cache key. Adaptive formats (HLS / DASH / SmoothStreaming)
        // fetch a manifest plus many segment URLs; a single customCacheKey
        // applies to ALL of those loads, so every segment collides on one
        // cache entry — the cache corrupts and playback fails with
        // "resource unavailable". Leaving the key unset lets ExoPlayer key
        // each segment by its own URL (cached per-URL).
        if (type == MediaType.DEFAULT) {
            options?.cacheKey?.let { builder.setCustomCacheKey(it) }
        }
        return builder.build()
    }

    companion object {
        fun fromMediaItem(item: MediaItem): AudioItem {
            return item.localConfiguration!!.tag as AudioItem
        }
    }
}

data class AudioItemOptions(
    val headers: MutableMap<String, String>? = null,
    val userAgent: String? = null,
    val resourceId: Int? = null,
    // C1 follow-up: optional stable cache key (Option B from
    // docs/design/audio-cache.md § 3). Threaded into the playback
    // `DataSpec.key` so prefetch and playback share one cache key
    // when the host app configures `cacheKeyTransform` JS-side.
    val cacheKey: String? = null,
    // Live (Icecast / Shoutcast) stream. Endless, so `MediaFactory`
    // skips the `CacheDataSource` wrap — caching would grow without
    // bound and the bytes are never replayed.
    val isLiveStream: Boolean = false,
)

enum class MediaType(val value: String) {
    /**
     * The default media type. Should be used for streams over HTTP or files
     */
    DEFAULT("default"),

    /**
     * The DASH media type for adaptive streams. Should be used with DASH manifests.
     */
    DASH("dash"),

    /**
     * The HLS media type for adaptive streams. Should be used with HLS playlists.
     */
    HLS("hls"),

    /**
     * The SmoothStreaming media type for adaptive streams. Should be used with SmoothStreaming manifests.
     */
    SMOOTH_STREAMING("smoothstreaming");
}