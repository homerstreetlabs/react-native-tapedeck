// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.extensions

import com.homerstreetlabs.kotlinaudio.models.AudioPlayerState
import com.homerstreetlabs.tapedeck.model.State

val AudioPlayerState.asLibState: State
    get() {
        return when(this) {
            AudioPlayerState.LOADING -> State.Loading
            AudioPlayerState.READY -> State.Ready
            AudioPlayerState.BUFFERING -> State.Buffering
            AudioPlayerState.PAUSED -> State.Paused
            AudioPlayerState.PLAYING -> State.Playing
            AudioPlayerState.IDLE -> State.None
            AudioPlayerState.ENDED -> State.Ended
            AudioPlayerState.ERROR -> State.Error
            AudioPlayerState.STOPPED -> State.Stopped
        }
    }
