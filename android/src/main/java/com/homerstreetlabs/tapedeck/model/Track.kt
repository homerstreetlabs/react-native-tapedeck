// Modified 2026-05-10 for react-native-tapedeck: read optional
// `cacheKey` from the JS-side track Bundle so the playback-path cache
// can use the stable `cacheKeyTransform` output instead of the
// (potentially rotating) URL (C1 follow-up).

package com.homerstreetlabs.tapedeck.model

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import com.homerstreetlabs.kotlinaudio.models.AudioItemOptions
import com.homerstreetlabs.kotlinaudio.models.MediaType
import com.homerstreetlabs.tapedeck.utils.BundleUtils
import androidx.media3.datasource.RawResourceDataSource

/**
 * @author Milen Pivchev @mpivchev
 */
@OptIn(UnstableApi::class)
class Track
    (context: Context, bundle: Bundle, ratingType: Int) : TrackMetadata() {
    var uri: Uri? = null
    var resourceId: Int?
    var type = MediaType.DEFAULT
    var contentType: String?
    var userAgent: String?
    var originalItem: Bundle
    var headers: HashMap<String, String>? = null
    val queueId: Long
    // C1 follow-up: optional stable cache key shipped from JS when a
    // `cacheKeyTransform` is configured. Threaded into `DataSpec.key`
    // by `MediaFactory` so the playback path keys the cache the same
    // way prefetch does. Null falls back to URI-based keying.
    var cacheKey: String? = null
    // Live (Icecast / Shoutcast) streams are endless. Threaded through
    // to `AudioItemOptions` so `MediaFactory` can skip wrapping them in
    // a `CacheDataSource` — caching an endless stream fills the disk
    // and the bytes are never replayed. Mirrors `Track.isLiveStream`
    // on iOS. Supplied by JS as `isLiveStream` on the track.
    var isLiveStream: Boolean = false

    override fun setMetadata(context: Context, bundle: Bundle?, ratingType: Int) {
        super.setMetadata(context, bundle, ratingType)
        originalItem.putAll(bundle)
    }

    fun toAudioItem(): TrackAudioItem {
        return TrackAudioItem(
            track = this,
            type = type,
            audioUrl = uri.toString(),
            artist = artist,
            title = title,
            albumTitle = album,
            artwork = artwork?.toString(),
            duration = duration,
            options = AudioItemOptions(headers, userAgent, resourceId, cacheKey, isLiveStream),
            mediaId = mediaId
        )
    }

    init {
        originalItem = bundle
        resourceId = BundleUtils.getRawResourceId(context, bundle, "url")
        uri = if (resourceId == 0) {
            resourceId = null
            BundleUtils.getUri(context, bundle, "url")
        } else {
            // RawResourceDataSource.buildRawResourceUri(resourceId!!)
            Uri.Builder().scheme(ContentResolver.SCHEME_ANDROID_RESOURCE).path(Integer. toString(
                resourceId!!
            )).build()
        }
        val trackType = bundle.getString("type", "default")
        for (t in MediaType.entries) {
            if (t.name.equals(trackType, ignoreCase = true)) {
                type = t
                break
            }
        }
        contentType = bundle.getString("contentType")
        userAgent = bundle.getString("userAgent")
        cacheKey = bundle.getString("cacheKey")
        isLiveStream = bundle.getBoolean("isLiveStream", false)
        val httpHeaders = bundle.getBundle("headers")
        if (httpHeaders != null) {
            headers = HashMap()
            for (header in httpHeaders.keySet()) {
                headers!![header] = httpHeaders.getString(header)!!
            }
        }
        setMetadata(context, bundle, ratingType)
        queueId = System.currentTimeMillis()
    }
}