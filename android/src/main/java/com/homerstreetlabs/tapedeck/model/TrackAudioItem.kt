// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.model

import com.homerstreetlabs.kotlinaudio.models.AudioItem
import com.homerstreetlabs.kotlinaudio.models.AudioItemOptions
import com.homerstreetlabs.kotlinaudio.models.MediaType

data class TrackAudioItem(
    val track: Track,
    override val type: MediaType,
    override var audioUrl: String,
    override var artist: String? = null,
    override var title: String? = null,
    override var albumTitle: String? = null,
    override val artwork: String? = null,
    override val duration: Long? = null,
    override val options: AudioItemOptions? = null,
    override val mediaId: String? = null
): AudioItem(audioUrl, type, artist, title, albumTitle, artwork, duration, options, mediaId)