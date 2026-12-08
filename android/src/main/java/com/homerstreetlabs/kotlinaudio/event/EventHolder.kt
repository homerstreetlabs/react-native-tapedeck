// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.kotlinaudio.event

class EventHolder internal constructor(private val playerEventHolder: PlayerEventHolder) {
    val audioItemTransition
        get() = playerEventHolder.audioItemTransition

    val onAudioFocusChanged
        get() = playerEventHolder.onAudioFocusChanged

    val onCommonMetadata
        get() = playerEventHolder.onCommonMetadata

    val onTimedMetadata
        get() = playerEventHolder.onTimedMetadata

    val onPlayerActionTriggeredExternally
        get() = playerEventHolder.onPlayerActionTriggeredExternally

    val playbackEnd
        get() = playerEventHolder.playbackEnd

    val playWhenReadyChange
        get() = playerEventHolder.playWhenReadyChange

    val stateChange
        get() = playerEventHolder.stateChange

    val playbackError
        get() = playerEventHolder.playbackError
}