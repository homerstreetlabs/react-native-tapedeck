package com.doublesymmetry.trackplayer.cast

import android.os.Bundle

/**
 * Glue between [CastBridge] and the local kotlin-audio player owned by
 * `MusicService` / `MusicModule`. Lets the bridge ask the local side for
 * "what should I send to the receiver right now?" on connect, and
 * "resume here, please" on disconnect — without `CastBridge` taking a
 * direct dependency on `MusicService` (which would couple the lifetime
 * of the cast bridge to the foreground service binding).
 *
 * Intentionally narrow: only the surface area the handoff needs.
 *
 * Method calls happen from the main thread (the Cast SDK invokes its
 * listeners on the main looper, and we hop back via the bridge's
 * `runOnMainSync` helper).
 */
internal interface CastPlaybackController {
    /**
     * Snapshot of the currently active local track, or `null` if the queue
     * is empty / not yet initialised. The returned bundle is the
     * `originalItem` Bundle the JS-side passed to `add()`, so all the
     * fields a Cast `MediaInfo` cares about (`url`, `title`, `artist`,
     * `album`, `artwork`, `contentType`, `duration`) are present.
     */
    fun snapshotActiveTrack(): Bundle?

    /** Local player position in milliseconds, or `0L` if unknown. */
    fun snapshotPositionMs(): Long

    /** Whether the local player would be playing if we hadn't paused it. */
    fun snapshotPlayWhenReady(): Boolean

    /**
     * Called at session-CONNECTED. The local player has its current state
     * snapshotted; the bridge is about to take over playback. Implementors
     * should pause the local player so audio doesn't double-play.
     */
    fun pauseLocalForCast()

    /**
     * Called at session-DISCONNECTED. [resumePositionMs] is the receiver's
     * last known position; [shouldResumePlaying] reflects whether the
     * receiver was actively playing when the session ended. Implementors
     * should seek the local player to [resumePositionMs] and set
     * playWhenReady accordingly.
     */
    fun resumeLocalAfterCast(resumePositionMs: Long, shouldResumePlaying: Boolean)
}
