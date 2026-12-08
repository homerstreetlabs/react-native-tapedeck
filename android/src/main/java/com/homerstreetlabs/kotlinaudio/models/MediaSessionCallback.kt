// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.kotlinaudio.models

import android.os.Bundle
import androidx.media3.common.C
import androidx.media3.common.Rating

sealed class MediaSessionCallback {
    class RATING(val rating: Rating, extras: Bundle?): MediaSessionCallback()
    object PLAY : MediaSessionCallback()
    object PAUSE : MediaSessionCallback()
    object NEXT : MediaSessionCallback()
    object PREVIOUS : MediaSessionCallback()
    object FORWARD : MediaSessionCallback()
    object REWIND : MediaSessionCallback()
    object STOP : MediaSessionCallback()
    class SEEK(val positionMs: Long): MediaSessionCallback()
    /** Jump to the queue item at [index], as when a car's queue list is tapped. */
    class SKIP(val index: Int, val positionMs: Long = C.TIME_UNSET): MediaSessionCallback()
}
