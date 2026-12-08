package com.homerstreetlabs.tapedeck.model

import android.content.Context
import android.net.Uri
import android.os.Bundle
import androidx.media3.common.Rating
import com.homerstreetlabs.tapedeck.extensions.NumberExt.Companion.toMilliseconds
import com.homerstreetlabs.tapedeck.utils.BundleUtils

abstract class TrackMetadata {
    var artwork: Uri? = null
    var title: String? = null
    var artist: String? = null
    var album: String? = null
    var date: String? = null
    var genre: String? = null
    var duration: Long? = null
    var rating: Rating? = null
    var mediaId: String? = null

    /**
     * Sets the fields [bundle] has a key for. A key with a null value
     * clears its field; a field without a key keeps its value, so a
     * partial update such as `{ title }` leaves the artist and artwork.
     */
    open fun setMetadata(context: Context, bundle: Bundle?, ratingType: Int) {
        if (bundle == null) return
        if (bundle.containsKey("artwork")) artwork = BundleUtils.getUri(context, bundle, "artwork")
        if (bundle.containsKey("title")) title = bundle.getString("title")
        if (bundle.containsKey("artist")) artist = bundle.getString("artist")
        if (bundle.containsKey("album")) album = bundle.getString("album")
        if (bundle.containsKey("date")) date = bundle.getString("date")
        if (bundle.containsKey("genre")) genre = bundle.getString("genre")
        if (bundle.containsKey("mediaId")) mediaId = bundle.getString("mediaId")
        if (bundle.containsKey("duration")) {
            duration = (bundle.get("duration") as? Number)?.toDouble()?.toMilliseconds()
        }
        if (bundle.containsKey("rating")) {
            rating = BundleUtils.getRating(bundle, "rating", ratingType)
        }
    }
}
