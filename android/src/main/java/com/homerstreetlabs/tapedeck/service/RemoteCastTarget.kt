package com.homerstreetlabs.tapedeck.service

/** The cast receiver, as far as carrying out a remote command needs it. */
interface RemoteCastTarget {
    fun isConnected(): Boolean
    fun isPlaying(): Boolean
    fun play()
    fun pause()
    fun seekTo(positionMs: Long)
    fun seekBy(offsetMs: Long)

    /** Loads the local player's active track on the receiver. */
    fun loadActiveTrack()
}
