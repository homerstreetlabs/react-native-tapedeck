// Modified 2026-05-08 for react-native-tapedeck: add sleep timer
// (duration + endOfTrack) with x² fade, bridge preloadNext / cancelPreload (B3),
// audio cache (C1) bridge methods, wire Cast bridge for feature C2,
// presentAirPlayPicker stub that rejects (B2 — iOS-only feature), D1a
// setBrowseTree / clearBrowseTree / provideBrowseChildren TurboModule methods
// that bridge JS to RNTapedeckBrowserService, and a setCarPlayTabs stub
// that rejects with `carplay_unsupported` (D2a — iOS-only feature).
// Modified 2026-05-09 for react-native-tapedeck: convert
// `getPlayWhenReady` and `getActiveTrackIndex` to synchronous TurboModule
// getters (A.1.a). The values are mirrored on this module from the existing
// kotlin-audio event flows (`event.playWhenReadyChange`,
// `event.audioItemTransition`) and from JS-side `setPlayWhenReady` /
// `skip*` write paths so the sync read never crosses the @MainThread
// boundary into ExoPlayer. Staleness window: one main-thread → flow
// collector hop (typically <1ms).
// Modified 2026-05-10 for react-native-tapedeck: wire the C2 Android
// playback handoff. After a Cast session connects, the play / pause /
// seek / skip / setPlayWhenReady JS-bridge methods fan out to
// `CastBridge` instead of (or in addition to) `MusicService`, so user
// controls drive the receiver. A `CastPlaybackController` adapter is
// installed onto the bridge once the foreground service is bound; the
// adapter snapshots the local player at session-CONNECTED so the bridge
// can `loadMedia()` the active track on the receiver, and resumes local
// playback at session-DISCONNECTED.
// Modified 2026-05-22 for react-native-tapedeck: extend the A.1.a
// sync-getter mirrors to cover getProgress / getQueue / isPlaying.
// Adds:
//   - `mirroredPositionSec` / `mirroredDurationSec` / `mirroredBufferedSec`
//     updated by a 250 ms main-thread position tick plus the existing
//     state-change / audioItemTransition flows so progress is fresh
//     enough for UI use without crossing the @MainThread boundary.
//   - `mirroredPlayerStateName` mirrored from the existing
//     `event.stateChange` flow — drives the new sync `isPlaying()`.
//   - `mirroredQueueBundles` refreshed on `audioItemTransition` and
//     after every queue-mutating write path (add / remove / move /
//     removeUpcomingTracks / setQueue / reset) so `getQueue()` returns
//     an accurate snapshot from the JS thread without a main-thread hop.
package com.homerstreetlabs.tapedeck.module

import com.homerstreetlabs.tapedeck.audioroute.AudioRouteMonitor
import com.homerstreetlabs.tapedeck.cast.CastBridge
import com.homerstreetlabs.tapedeck.cast.CastPlaybackController
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.annotations.ReactModule
import android.annotation.SuppressLint
import android.content.*
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.PowerManager
import android.net.Uri
import android.support.v4.media.RatingCompat
import androidx.media3.common.MediaItem
import androidx.media.utils.MediaConstants
import androidx.media3.common.MediaMetadata
import com.homerstreetlabs.kotlinaudio.models.Capability
import com.homerstreetlabs.kotlinaudio.models.RepeatMode
import com.homerstreetlabs.tapedeck.extensions.asLibState
import com.homerstreetlabs.tapedeck.model.State
import com.homerstreetlabs.tapedeck.model.Track
import com.homerstreetlabs.tapedeck.module.MusicEvents.Companion.EVENT_INTENT
import com.homerstreetlabs.tapedeck.service.JsRemoteListeners
import com.homerstreetlabs.tapedeck.service.MusicService
import com.homerstreetlabs.tapedeck.service.RemoteCastTarget
import com.homerstreetlabs.tapedeck.utils.AppForegroundTracker
import com.homerstreetlabs.tapedeck.utils.RejectionException
import com.facebook.react.bridge.*
import androidx.media3.common.Player
import androidx.media3.session.MediaBrowser
import androidx.media3.session.SessionToken
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.yield
import timber.log.Timber
import java.util.*
import javax.annotation.Nonnull

import com.homerstreetlabs.tapedeck.NativeTrackPlayerSpec
import com.homerstreetlabs.tapedeck.cache.AudioCacheManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext


/**
 * @author Milen Pivchev @mpivchev
 */
@ReactModule(name = MusicModule.NAME)
class MusicModule(reactContext: ReactApplicationContext) : NativeTrackPlayerSpec(reactContext),
    ServiceConnection {
    private lateinit var browser: MediaBrowser
    private var playerOptions: Bundle? = null
    private var isServiceBound = false
    private var isSetupRequested = false
    private val pendingSetupPromises = mutableListOf<Promise>()
    // Completed when the service binds after `setupPlayer`, or failed when
    // the bind could not start. Null until `setupPlayer` is first called.
    // Only touched on the main thread. See [verifyServiceBoundOrReject].
    private var serviceBind: CompletableDeferred<Unit>? = null
    private var bindWaiters = 0
    private val scope = MainScope()
    private lateinit var musicService: MusicService
    private val context = reactContext

    // Cast (Chromecast) — initialized lazily so we don't touch the SDK when
    // the Gradle flag is off or the host app didn't wire up the manifest.
    private val castBridge: CastBridge by lazy {
        CastBridge(reactContext.applicationContext, reactContext)
    }

    // Audio route monitor — watches AudioManager device changes and
    // mirrors the active output set so the sync getter can read it
    // without an async hop. Started in `onServiceConnected` so it has
    // the same lifecycle as the player.
    private val audioRouteMonitor: AudioRouteMonitor by lazy {
        AudioRouteMonitor(reactContext.applicationContext).apply {
            onRouteChanged = { bundle ->
                this@MusicModule.musicService.emit(
                    MusicEvents.AUDIO_ROUTE_CHANGED,
                    bundle
                )
            }
        }
    }

    // ----- Sync getter mirrors (A.1.a) -----
    //
    // These volatile fields shadow `musicService.playWhenReady` and
    // `musicService.getCurrentTrackIndex()` so that the synchronous
    // TurboModule getters can answer from the JS thread without crossing
    // the @MainThread boundary into ExoPlayer (which would throw).
    //
    // Updates happen from three places:
    //   1. `onServiceConnected` seeds the values once the service binder
    //      is available.
    //   2. Coroutine collectors on `musicService.event.playWhenReadyChange`
    //      / `event.audioItemTransition` keep the mirrors in lock-step
    //      with the actual player state, including system-driven changes
    //      (lock screen, headphone clicks, audio-focus loss, etc.).
    //   3. The JS-thread write paths (`setPlayWhenReady`, `skip*`) update
    //      the mirror immediately so a `setPlayWhenReady(true)` followed
    //      by a `getPlayWhenReady()` returns `true` without waiting for
    //      the main-thread flow to round-trip.
    @Volatile private var mirroredPlayWhenReady: Boolean = false
    @Volatile private var mirroredActiveTrackIndex: Int = -1
    @Volatile private var mirroredQueueSize: Int = 0
    // Progress mirrors (seconds). Updated by [mirrorPositionTickJob] on
    // a 250 ms main-thread tick; also refreshed inside the
    // `audioItemTransition` collector so duration/buffered jump to the
    // new item's values immediately after a transition rather than
    // waiting for the next tick.
    @Volatile private var mirroredPositionSec: Double = 0.0
    @Volatile private var mirroredDurationSec: Double = 0.0
    @Volatile private var mirroredBufferedSec: Double = 0.0
    // Mirror of the public state name (matches `State.*.state`). Drives
    // the sync `isPlaying()` getter.
    @Volatile private var mirroredPlayerStateName: String = State.None.state
    // Snapshot of the queue as a list of original Bundles. We hand out
    // a WritableArray built from this on every `getQueue()` call so
    // mutating the returned array doesn't leak into the mirror.
    @Volatile private var mirroredQueueBundles: List<Bundle> = emptyList()
    private var mirrorPwrJob: Job? = null
    private var mirrorTrackIdxJob: Job? = null
    private var mirrorStateJob: Job? = null
    private var mirrorPositionTickJob: Job? = null

    // ----- Sleep timer state -----
    private sealed class SleepTimerKind {
        data class Duration(val ms: Long, val fadeMs: Long) : SleepTimerKind()
        data class EndOfTrack(val tracksRemaining: Int, val fadeMs: Long) : SleepTimerKind()
    }
    private var sleepTimerKind: SleepTimerKind? = null
    private var sleepTimerArmedAtMs: Long = 0L
    private var sleepTimerDurationMs: Long = 0L
    private var sleepTimerOriginalVolume: Float = 1.0f
    private var sleepTimerTracksElapsed: Int = 0
    private var sleepTimerCountdownJob: Job? = null
    private var sleepTimerTickJob: Job? = null
    private var sleepTimerFadeJob: Job? = null
    private var sleepTimerTransitionJob: Job? = null
    private var sleepTimerEndOfTrackFadeJob: Job? = null

    @Nonnull
    override fun getName(): String {
      return NAME
    }

    companion object {
      const val NAME = "TrackPlayer"

      /** Rejection code for a queue index outside the queue (same as iOS). */
      private const val INDEX_OUT_OF_BOUNDS = "index_out_of_bounds"

      /** How long a call made during `setupPlayer` waits for the service. */
      private const val SERVICE_BIND_TIMEOUT_MS = 10_000L

      private const val LISTENER_WAKE_LOCK_TAG = "com.homerstreetlabs.tapedeck:listener"

      /** Longest the app is kept awake for one pending listener. */
      private const val LISTENER_WAKE_LOCK_TIMEOUT_MS = 5_000L
    }

    override fun addListener(eventType: String) {
        // No implementation needed for TurboModule
        // This implements the abstract method required by NativeTrackPlayerSpec
    }

    override fun removeListeners(count: Double) {
        // No implementation needed for TurboModule
        // This implements the abstract method required by NativeTrackPlayerSpec
    }

    override fun setHandledRemoteEvents(eventNames: ReadableArray) {
        val events = HashSet<String>()
        for (i in 0 until eventNames.size()) {
            if (eventNames.getType(i) == ReadableType.String) {
                eventNames.getString(i)?.let { events.add(it) }
            }
        }
        JsRemoteListeners.report(events)
    }

    /**
     * Held while a JS listener's promise is pending, so a listener that
     * awaits before it calls `play()` still runs with the screen off. The
     * timeout caps a promise that never settles. Separate from the
     * playback service's wake lock, which follows the service.
     */
    private val listenerWakeLock: PowerManager.WakeLock? by lazy {
        try {
            (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, LISTENER_WAKE_LOCK_TAG)
                .apply { setReferenceCounted(false) }
        } catch (t: Throwable) {
            Timber.w(t, "Could not create the listener wake lock")
            null
        }
    }

    override fun setListenerPending(pending: Boolean) {
        val lock = listenerWakeLock ?: return
        try {
            if (pending) {
                lock.acquire(LISTENER_WAKE_LOCK_TIMEOUT_MS)
            } else if (lock.isHeld) {
                lock.release()
            }
        } catch (t: Throwable) {
            Timber.w(t, "Could not update the listener wake lock")
        }
    }

    override fun setBrowseRootChildrenStyle(style: ReadableMap) {
        com.homerstreetlabs.tapedeck.auto.BrowseStore.persistRootChildrenStyle(
            context,
            com.homerstreetlabs.tapedeck.auto.BrowseExtras.childrenStyle(Arguments.toBundle(style)),
        )
    }

    override fun initialize() {
        AppForegroundTracker.start()
    }

    override fun invalidate() {
        // The next JS runtime reports its own listeners; until then
        // commands with no queue are held and the rest run natively.
        JsRemoteListeners.reset()
        setListenerPending(false)
        super.invalidate()
    }

    override fun onServiceConnected(name: ComponentName, service: IBinder) {
        launchInScope {
            // If a binder already exists, don't get a new one
            if (!::musicService.isInitialized) {
                val binder: MusicService.MusicBinder = service as MusicService.MusicBinder
                musicService = binder.service
                musicService.remoteCastTarget = remoteCastTarget
                musicService.setupPlayer(playerOptions)
            }

            isServiceBound = true

            // Seed and start the sync-getter mirrors (A.1.a). We're on the
            // main thread here (MainScope), so the @MainThread reads are safe.
            mirroredPlayWhenReady = musicService.playWhenReady
            mirroredQueueSize = musicService.tracks.size
            mirroredActiveTrackIndex = if (mirroredQueueSize == 0) -1 else musicService.getCurrentTrackIndex()
            refreshQueueMirror()
            refreshProgressMirror()
            mirroredPlayerStateName = musicService.state.asPublicState()
            startSyncGetterMirrors()

            // Wire the Cast bridge's local-player adapter (C2). The bridge
            // calls back into this adapter on session-CONNECTED (snapshot
            // & pause local) and session-DISCONNECTED (seek & resume local).
            // We install it eagerly so a session that's already live before
            // setupPlayer completes still gets a clean handoff once the
            // service binds.
            installCastPlaybackController()

            // Start watching audio device changes so getAudioRoute and the
            // AudioRouteChanged event have current data. Idempotent.
            audioRouteMonitor.start()

            musicService.startPlaybackServiceTask()
            pendingSetupPromises.forEach { it.resolve(null) }
            pendingSetupPromises.clear()
            // Release the calls that were made while binding, after the
            // setupPlayer promises so they resolve first.
            serviceBind?.complete(Unit)
        }
    }

    /**
     * Construct and install the [CastPlaybackController] adapter that
     * `CastBridge` uses to coordinate the local <-> remote handoff.
     *
     * Snapshot reads (`snapshotActiveTrack`, `snapshotPositionMs`,
     * `snapshotPlayWhenReady`) and the resume path (`resumeLocalAfterCast`)
     * are all called on the main thread (the Cast SDK invokes its
     * listeners on the main looper, and the bridge hops via its
     * `runOnMainSync` helper before invoking us). That's the same thread
     * `MusicService`'s `@MainThread` accessors require.
     */
    private fun installCastPlaybackController() {
        val controller = object : CastPlaybackController {
            override fun snapshotActiveTrack(): Bundle? {
                if (!::musicService.isInitialized) return null
                return musicService.currentTrack?.originalItem
            }

            override fun snapshotPositionMs(): Long {
                if (!::musicService.isInitialized) return 0L
                val seconds = musicService.getPositionInSeconds()
                if (seconds.isNaN() || seconds < 0) return 0L
                return (seconds * 1000.0).toLong()
            }

            override fun snapshotPlayWhenReady(): Boolean {
                if (!::musicService.isInitialized) return false
                return musicService.playWhenReady
            }

            override fun pauseLocalForCast() {
                if (!::musicService.isInitialized) return
                // Don't clear the queue — we need it intact for resume on
                // disconnect. Just pause; the receiver takes over audio.
                musicService.pause()
                mirroredPlayWhenReady = false
                // Re-emit the active track so useActiveMediaItem() refreshes
                // with the full originalItem (including extras, artist, etc.)
                // — the hook might be holding a stale partial track from a
                // metadata-merge event or an initial load before extras were
                // attached. This is a no-op when the track hasn't changed.
                refreshActiveTrackEvent()
            }

            override fun resumeLocalAfterCast(
                resumePositionMs: Long,
                shouldResumePlaying: Boolean,
            ) {
                if (!::musicService.isInitialized) return
                if (resumePositionMs > 0L) {
                    musicService.seekTo((resumePositionMs / 1000.0).toFloat())
                }
                if (shouldResumePlaying) {
                    musicService.play()
                    mirroredPlayWhenReady = true
                } else {
                    musicService.pause()
                    mirroredPlayWhenReady = false
                }
                // Re-emit the active track with the full originalItem so JS
                // hooks see the correct data after Cast disconnect.
                refreshActiveTrackEvent()
                refreshQueueMirror()
                refreshProgressMirror()
            }
        }
        castBridge.setLocalController(controller)
    }

    private val remoteCastTarget = object : RemoteCastTarget {
        override fun isConnected() = castBridge.isConnected()
        override fun isPlaying() = castBridge.isReceiverPlaying()
        override fun play() {
            castBridge.play()
        }
        override fun pause() {
            castBridge.pause()
        }
        override fun seekTo(positionMs: Long) {
            castBridge.seekToMs(positionMs)
        }
        override fun seekBy(offsetMs: Long) {
            val currentMs = castBridge.getApproximateStreamPositionMs()
            castBridge.seekToMs((currentMs + offsetMs).coerceAtLeast(0L))
        }
        override fun loadActiveTrack() = sendActiveTrackToReceiver(null)
    }

    /**
     * Subscribes to kotlin-audio event flows so the volatile mirrors keep
     * pace with player state. Called once per service binding from
     * [onServiceConnected]. The collectors run on the main thread (the
     * MainScope this module uses), which is where ExoPlayer reads must
     * happen — they never read from the JS thread.
     */
    private fun startSyncGetterMirrors() {
        mirrorPwrJob?.cancel()
        mirrorPwrJob = scope.launch {
            try {
                musicService.event.playWhenReadyChange.collect { evt ->
                    mirroredPlayWhenReady = evt.playWhenReady
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }

        mirrorTrackIdxJob?.cancel()
        mirrorTrackIdxJob = scope.launch {
            try {
                musicService.event.audioItemTransition.collect { _ ->
                    // We're on the main thread inside this collector, so reading
                    // the player is safe. Refresh both mirrors in lock-step so
                    // an empty queue presents as `-1` rather than a stale index.
                    mirroredQueueSize = musicService.tracks.size
                    mirroredActiveTrackIndex = if (mirroredQueueSize == 0) {
                        -1
                    } else {
                        musicService.getCurrentTrackIndex()
                    }
                    // The active item changed → its progress/duration just
                    // shifted, and the queue may have advanced. Refresh both
                    // snapshots before any sync getter has a chance to read
                    // stale values.
                    refreshProgressMirror()
                    refreshQueueMirror()
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }

        mirrorStateJob?.cancel()
        mirrorStateJob = scope.launch {
            try {
                musicService.event.stateChange.collect { state ->
                    mirroredPlayerStateName = state.asPublicState()
                    // State changes (loading → playing, etc.) are when duration
                    // / buffered jump in big steps. Refresh once on each
                    // transition so the sync getter doesn't lag a full tick.
                    refreshProgressMirror()
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }

        mirrorPositionTickJob?.cancel()
        mirrorPositionTickJob = scope.launch {
            try {
                while (isActive) {
                    if (isServiceBound) {
                        refreshProgressMirror()
                    }
                    // 250 ms is a good middle ground between UI freshness
                    // (humans don't notice <300 ms position drift on a
                    // seekbar) and wakelock cost. The tick runs in MainScope
                    // so the ExoPlayer reads stay on the main thread.
                    delay(250L)
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }
    }

    /**
     * Snapshot position / duration / buffered into the mirrors. Must be
     * called from the main thread — that's the only place ExoPlayer
     * permits these reads. NaN coming back from the player (early-load
     * window) is normalised to `0.0` so the JS getter never observes
     * NaN.
     */
    private fun refreshProgressMirror() {
        if (!::musicService.isInitialized) return
        val pos = musicService.getPositionInSeconds()
        val dur = musicService.getDurationInSeconds()
        val buf = musicService.getBufferedPositionInSeconds()
        mirroredPositionSec = if (pos.isNaN() || pos < 0.0) 0.0 else pos
        mirroredDurationSec = if (dur.isNaN() || dur < 0.0) 0.0 else dur
        mirroredBufferedSec = if (buf.isNaN() || buf < 0.0) 0.0 else buf
    }

    /**
     * Snapshot the current queue into [mirroredQueueBundles]. Called
     * after every queue-mutating write path and from the
     * `audioItemTransition` collector. The bundles we store are the
     * `originalItem` payloads — the same shape JS sent us — so the
     * round-trip through [getQueue] is lossless.
     */
    private fun refreshQueueMirror() {
        if (!::musicService.isInitialized) {
            mirroredQueueBundles = emptyList()
            return
        }
        mirroredQueueBundles = musicService.tracks.map { it.originalItem }
    }

    /**
     * Emit a [MusicEvents.PLAYBACK_ACTIVE_TRACK_CHANGED] event with the
     * full `originalItem` (including `extras`, `artist`, etc.) for the
     * current track. Called from the Cast connect/disconnect paths so
     * `useActiveMediaItem()` refreshes with the complete track data.
     */
    private fun refreshActiveTrackEvent() {
        if (!::musicService.isInitialized) return
        val tracks = musicService.tracks
        if (tracks.isEmpty()) return
        val index = musicService.getCurrentTrackIndex()
        if (index < 0 || index >= tracks.size) return
        val bundle = Bundle().apply {
            putDouble("lastPosition", musicService.getPositionInSeconds())
            putInt("index", index)
            putBundle("track", tracks[index].originalItem)
            // A resync of the same track, not a transition. None of the
            // reasons fits exactly; "playlistChanged" (the queue-level
            // catch-all) is the one listeners treat as "re-read the
            // track", which is what this event is for.
            putString("reason", "playlistChanged")
        }
        musicService.emit(MusicEvents.PLAYBACK_ACTIVE_TRACK_CHANGED, bundle)
    }

    /**
     * Maps the kotlin-audio `AudioPlayerState` enum onto the public
     * state-name strings exposed via the [State] enum (the same names
     * `usePlaybackState` consumes). Defined here so the mirror lookup
     * stays a single in-memory read.
     */
    private fun com.homerstreetlabs.kotlinaudio.models.AudioPlayerState.asPublicState(): String =
        this.asLibState.state

    /**
     * Called when a connection to the Service has been lost.
     */
    override fun onServiceDisconnected(name: ComponentName) {
        launchInScope {
            isServiceBound = false
            // Detach the cast bridge from the (now stale) local player.
            // A subsequent rebind reinstalls a fresh adapter via
            // `installCastPlaybackController()`.
            if (::musicService.isInitialized) musicService.remoteCastTarget = null
            try {
                castBridge.setLocalController(null)
            } catch (_: Throwable) { /* best-effort */ }
        }
    }

    /**
     * Checks whether the service is bound, or rejects. Returns whether the
     * promise was rejected.
     *
     * Once `setupPlayer` has started binding, calls made before the bind
     * completes (a non-awaited `setupPlayer(); add(); play()`, common in
     * background starts) wait for it instead of rejecting, for up to
     * [SERVICE_BIND_TIMEOUT_MS]. They resume in call order: each call is
     * its own main-thread coroutine launched in call order, and a
     * [CompletableDeferred] resumes its waiters in the order they
     * suspended. [bindWaiters] covers the remaining gap: a call that was
     * already queued on the main thread when the bind completed must not
     * overtake the calls that were waiting for it, so it yields until
     * they have resumed. Calls made before any `setupPlayer` still reject
     * straight away.
     */
    private suspend fun verifyServiceBoundOrReject(promise: Promise): Boolean {
        if (isServiceBound) {
            while (bindWaiters > 0) yield()
            return false
        }

        val pendingBind = serviceBind
        if (pendingBind != null) {
            bindWaiters++
            val bound = try {
                withTimeoutOrNull(SERVICE_BIND_TIMEOUT_MS) { pendingBind.await() } != null
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (_: Exception) {
                // The bind failed; setupPlayer has already rejected its own promise.
                false
            } finally {
                bindWaiters--
            }
            if (bound && isServiceBound) return false
        }

        promise.reject(
            "player_not_initialized",
            "The player is not initialized. Call setupPlayer first."
        )
        return true
    }

    private fun bundleToTrack(bundle: Bundle): Track {
        return Track(context, bundle, musicService.ratingType)
    }

    private fun rejectWithException(callback: Promise, exception: Exception) {
        when (exception) {
            is RejectionException -> {
                callback.reject(exception.code, exception)
            }
            else -> {
                callback.reject("runtime_exception", exception)
            }
        }
    }

    private fun readableArrayToTrackList(data: ReadableArray?): MutableList<Track> {
        val bundleList = Arguments.toList(data)
        if (bundleList !is ArrayList) {
            throw RejectionException("invalid_parameter", "Was not given an array of tracks")
        }
        return bundleList.map {
            if (it is Bundle) {
                bundleToTrack(it)
            } else {
                throw RejectionException(
                    "invalid_track_object",
                    "Track was not a dictionary type"
                )
            }
        }.toMutableList()
    }

    /* ****************************** API ****************************** */
    override fun getTypedExportedConstants(): Map<String, Any> {
        return HashMap<String, Any>().apply {
            // Capabilities
            this["CAPABILITY_PLAY"] = Capability.PLAY.ordinal
            this["CAPABILITY_PLAY_FROM_ID"] = Capability.PLAY_FROM_ID.ordinal
            this["CAPABILITY_PLAY_FROM_SEARCH"] = Capability.PLAY_FROM_SEARCH.ordinal
            this["CAPABILITY_PAUSE"] = Capability.PAUSE.ordinal
            this["CAPABILITY_STOP"] = Capability.STOP.ordinal
            this["CAPABILITY_SEEK_TO"] = Capability.SEEK_TO.ordinal
            this["CAPABILITY_SKIP"] = OnErrorAction.SKIP.ordinal
            this["CAPABILITY_SKIP_TO_NEXT"] = Capability.SKIP_TO_NEXT.ordinal
            this["CAPABILITY_SKIP_TO_PREVIOUS"] = Capability.SKIP_TO_PREVIOUS.ordinal
            this["CAPABILITY_SET_RATING"] = Capability.SET_RATING.ordinal
            this["CAPABILITY_JUMP_FORWARD"] = Capability.JUMP_FORWARD.ordinal
            this["CAPABILITY_JUMP_BACKWARD"] = Capability.JUMP_BACKWARD.ordinal

            // States
            this["STATE_NONE"] = State.None.state
            this["STATE_READY"] = State.Ready.state
            this["STATE_PLAYING"] = State.Playing.state
            this["STATE_PAUSED"] = State.Paused.state
            this["STATE_STOPPED"] = State.Stopped.state
            this["STATE_BUFFERING"] = State.Buffering.state
            this["STATE_LOADING"] = State.Loading.state

            // Rating Types
            this["RATING_HEART"] = RatingCompat.RATING_HEART
            this["RATING_THUMBS_UP_DOWN"] = RatingCompat.RATING_THUMB_UP_DOWN
            this["RATING_3_STARS"] = RatingCompat.RATING_3_STARS
            this["RATING_4_STARS"] = RatingCompat.RATING_4_STARS
            this["RATING_5_STARS"] = RatingCompat.RATING_5_STARS
            this["RATING_PERCENTAGE"] = RatingCompat.RATING_PERCENTAGE

            // Repeat Modes
            this["REPEAT_OFF"] = Player.REPEAT_MODE_OFF
            this["REPEAT_TRACK"] = Player.REPEAT_MODE_ONE
            this["REPEAT_QUEUE"] = Player.REPEAT_MODE_ALL

            // Pitch Algorithm: No-op on android
            this["PITCH_ALGORITHM_LINEAR"] = -1
            this["PITCH_ALGORITHM_MUSIC"] = -2
            this["PITCH_ALGORITHM_VOICE"] = -3
        }
    }

    @SuppressLint("UnspecifiedRegisterReceiverFlag")
    override fun setupPlayer(data: ReadableMap?, promise: Promise) = launchInScope(promise) {
        if (isServiceBound) {
            promise.resolve(null)
            return@launchInScope
        }
        pendingSetupPromises.add(promise)
        if (isSetupRequested) return@launchInScope
        isSetupRequested = true
        val bind = CompletableDeferred<Unit>()
        serviceBind = bind

        playerOptions = Arguments.toBundle(data)

        val musicModule = this
        val musicEvents = MusicEvents(context)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(
                    musicEvents,
                    IntentFilter(EVENT_INTENT), Context.RECEIVER_NOT_EXPORTED
                )
            } else {
                context.registerReceiver(
                    musicEvents,
                    IntentFilter(EVENT_INTENT)
                )
            }
            Intent(context, MusicService::class.java).also { intent ->
                if (!context.bindService(intent, musicModule, Context.BIND_AUTO_CREATE)) {
                    // A failed bind still registers the connection, so release it.
                    context.unbindService(musicModule)
                    throw RejectionException(
                        message = "Could not bind the playback service",
                        code = "service_bind_failed"
                    )
                }
                val sessionToken =
                    SessionToken(context, ComponentName(context, MusicService::class.java))
                val browserFuture = MediaBrowser.Builder(context, sessionToken).buildAsync()
                // browser = browserFuture.get()
            }
        } catch (exception: Exception) {
            Timber.w(exception, "Could not initialize service")
            runCatching { context.unregisterReceiver(musicEvents) }
            isSetupRequested = false
            pendingSetupPromises.forEach { rejectWithException(it, exception) }
            pendingSetupPromises.clear()
            // Calls waiting on this bind reject with player_not_initialized,
            // and later calls do too until setupPlayer is called again.
            bind.completeExceptionally(exception)
            if (serviceBind === bind) serviceBind = null
        }
    }

    override fun updateOptions(data: ReadableMap?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        val options = Arguments.toBundle(data)

        options?.let {
            musicService.updateOptions(it)
        }

        callback.resolve(null)
    }

    // override fun add(data: Double, y: Double): Double {
    //   return 1.0
    // }
    override fun add(data: ReadableArray, insertBeforeIndex: Double?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        val insertBeforeIndexInt = insertBeforeIndex?.toInt() ?: 0;
        try {
            val tracks = readableArrayToTrackList(data);
            if (insertBeforeIndexInt < -1 || insertBeforeIndexInt > musicService.tracks.size) {
                callback.reject("index_out_of_bounds", "The track index is out of bounds")
                return@launchInScope
            }
            val index = if (insertBeforeIndexInt == -1) musicService.tracks.size else insertBeforeIndexInt
            musicService.add(
                tracks,
                index
            )
            refreshQueueMirror()
            callback.resolve(index)
        } catch (exception: Exception) {
            rejectWithException(callback, exception)
        }
    }

    override fun load(data: ReadableMap?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        if (data == null) {
            callback.resolve(null)
            return@launchInScope
        }
        val bundle = Arguments.toBundle(data);
        if (bundle is Bundle) {
            musicService.load(bundleToTrack(bundle))
            // `load` swaps the active item, so the queue snapshot
            // changes. Refresh in lock-step with the swap.
            refreshQueueMirror()
            callback.resolve(null)
        } else {
            callback.reject("invalid_track_object", "Track was not a dictionary type")
        }
    }

    override fun move(fromIndex: Double, toIndex: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        // Same bounds as iOS: `fromIndex` must name a queued track,
        // `toIndex` may run past the end (the track then moves last).
        if (fromIndex.isNaN() || fromIndex < 0 || fromIndex.toInt() >= musicService.tracks.size) {
            callback.reject(INDEX_OUT_OF_BOUNDS, "The fromIndex is out of bounds")
            return@launchInScope
        }
        if (toIndex.isNaN() || toIndex < 0) {
            callback.reject(INDEX_OUT_OF_BOUNDS, "The toIndex is out of bounds")
            return@launchInScope
        }
        musicService.move(fromIndex.toInt(), toIndex.toInt())
        refreshQueueMirror()
        callback.resolve(null)
    }

    override fun remove(data: ReadableArray?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        val inputIndexes = Arguments.toList(data)
        if (inputIndexes != null) {
            val size = musicService.tracks.size
            val indexes: ArrayList<Int> = ArrayList();
            for (inputIndex in inputIndexes) {
                // The bridge hands whole numbers over as Int and anything
                // else as Double; a fractional or non-numeric entry is
                // not a queue index, so reject it rather than throwing.
                val number = (inputIndex as? Number)?.toDouble()
                val index = if (number != null && number == Math.floor(number)) {
                    number.toInt()
                } else {
                    -1
                }
                if (index < 0 || index >= size) {
                    callback.reject(
                        INDEX_OUT_OF_BOUNDS,
                        "One or more indexes was out of bounds"
                    )
                    return@launchInScope
                }
                indexes.add(index)
            }
            musicService.remove(indexes)
            refreshQueueMirror()
        }
        callback.resolve(null)
    }

    override fun updateMetadataForTrack(index: Double, map: ReadableMap?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        if (index < 0 || index >= musicService.tracks.size) {
            callback.reject("index_out_of_bounds", "The index is out of bounds")
            return@launchInScope
        }

        Arguments.toBundle(map)?.let {
            musicService.updateMetadataForTrack(index.toInt(), it)
        }

        callback.resolve(null)
    }

    override fun updateNowPlayingMetadata(map: ReadableMap?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        if (musicService.tracks.isEmpty()) {
            callback.reject("no_current_item", "There is no current item in the player")
            return@launchInScope
        }

        Arguments.toBundle(map)?.let {
            musicService.updateNowPlayingMetadata(it)
        }

        callback.resolve(null)
    }

    override fun removeUpcomingTracks(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.removeUpcomingTracks()
        refreshQueueMirror()
        callback.resolve(null)
    }

    override fun skip(index: Double, initialTime: Double?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        // Validate before touching the mirror: an out-of-range index used
        // to be written to `mirroredActiveTrackIndex` and then crash the
        // app when the player rejected the seek.
        if (index.isNaN() || index < 0 || index.toInt() >= musicService.tracks.size) {
            callback.reject(INDEX_OUT_OF_BOUNDS, "The track index is out of bounds")
            return@launchInScope
        }

        // Write-through the active-index mirror (A.1.a). The
        // audioItemTransition collector will reconcile, but this keeps
        // a synchronous read immediately consistent with the just-issued skip.
        mirroredActiveTrackIndex = index.toInt()
        // Update the local player's index *and* the local position so a
        // subsequent disconnect resumes at the new track.
        musicService.skip(index.toInt())

        if (initialTime != null && initialTime >= 0) {
            musicService.seekTo(initialTime.toFloat())
        }

        if (castBridge.isConnected()) {
            // Re-load the new active track on the receiver. We pause
            // local first so the briefly-paused-then-skipped state doesn't
            // resume audio locally before the receiver picks up.
            musicService.pause()
            sendActiveTrackToReceiver(initialTime)
        }

        callback.resolve(null)
    }

    override fun skipToNext(initialTime: Double?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.skipToNext()

        if (initialTime != null && initialTime >= 0) {
            musicService.seekTo(initialTime.toFloat())
        }

        if (castBridge.isConnected()) {
            musicService.pause()
            sendActiveTrackToReceiver(initialTime)
        }

        callback.resolve(null)
    }

    override fun skipToPrevious(initialTime: Double?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.skipToPrevious()

        if (initialTime != null && initialTime >= 0) {
            musicService.seekTo(initialTime.toFloat())
        }

        if (castBridge.isConnected()) {
            musicService.pause()
            sendActiveTrackToReceiver(initialTime)
        }

        callback.resolve(null)
    }

    /**
     * Helper: re-load the local player's active track on the receiver.
     * Used by `skip*` while casting so the receiver follows the queue
     * cursor. `initialTime` is honored if provided, else 0.
     */
    private fun sendActiveTrackToReceiver(initialTimeSeconds: Double?) {
        val track = musicService.currentTrack?.originalItem ?: return
        val positionMs = (((initialTimeSeconds ?: 0.0) * 1000.0).toLong()).coerceAtLeast(0L)
        // Auto-play on receiver if user was playing locally (mirror == true).
        castBridge.loadMedia(track, positionMs, mirroredPlayWhenReady)
    }

    override fun reset(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        // Stop and clear in the same main-thread turn. This body used to
        // suspend for 300 ms between the two, and calls JS issued right
        // after reset() without awaiting it (setQueue / add / play) ran
        // in that gap and were then wiped by clear(). Nothing needs the
        // pause: stop() takes effect synchronously and the state events
        // it raises are delivered in order either way.
        musicService.stop()
        musicService.clear()

        // Write-through the active-index / queue-size mirrors so a
        // synchronous getActiveTrackIndex() right after reset returns null
        // without waiting for the audioItemTransition flow to fire (A.1.a).
        mirroredActiveTrackIndex = -1
        mirroredQueueSize = 0
        mirroredQueueBundles = emptyList()
        // Progress mirrors also zero out so a sync getProgress() right
        // after reset doesn't return the last item's stale position.
        mirroredPositionSec = 0.0
        mirroredDurationSec = 0.0
        mirroredBufferedSec = 0.0

        callback.resolve(null)
    }

    override fun play(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        if (castBridge.isConnected()) {
            // Casting: the local player is paused and the receiver owns
            // playback. Forward the command to the receiver instead of
            // double-driving local Exo.
            castBridge.play()
        } else {
            musicService.play()
        }
        callback.resolve(null)
    }

    override fun pause(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        if (castBridge.isConnected()) {
            castBridge.pause()
        } else {
            musicService.pause()
        }
        callback.resolve(null)
    }

    override fun stop(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.stop()
        callback.resolve(null)
    }

    override fun seekTo(seconds: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        if (castBridge.isConnected()) {
            castBridge.seekToMs((seconds * 1000.0).toLong())
        } else {
            musicService.seekTo(seconds.toFloat())
        }
        callback.resolve(null)
    }

    override fun seekBy(offset: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        if (castBridge.isConnected()) {
            // The receiver doesn't expose a relative seek; compute from
            // its own approximate position. Falls through to a no-op if
            // the receiver hasn't reported a position yet.
            val currentMs = castBridge.getApproximateStreamPositionMs()
            castBridge.seekToMs((currentMs + (offset * 1000.0).toLong()).coerceAtLeast(0L))
        } else {
            musicService.seekBy(offset.toFloat())
        }
        callback.resolve(null)
    }

    override fun seekToLiveEdge(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        // Cast receivers manage their own live edge; there is no
        // remote equivalent to expose, so this is a local-only op.
        if (!castBridge.isConnected()) {
            musicService.seekToLiveEdge()
        }
        callback.resolve(null)
    }

    override fun retry(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.retry()
        callback.resolve(null)
    }

    override fun setVolume(volume: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.setVolume(volume.toFloat())
        callback.resolve(null)
    }

    override fun getVolume(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        callback.resolve(musicService.getVolume())
    }

    override fun setRate(rate: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.setRate(rate.toFloat())
        callback.resolve(null)
    }

    override fun getRate(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        callback.resolve(musicService.getRate())
    }

    override fun setRepeatMode(mode: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        musicService.setRepeatMode(RepeatMode.fromOrdinal(mode.toInt()))
        callback.resolve(null)
    }

    override fun getRepeatMode(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        callback.resolve(musicService.getRepeatMode().ordinal)
    }

    override fun setPlayWhenReady(playWhenReady: Boolean, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        // Write-through the mirror so a synchronous `getPlayWhenReady()`
        // immediately after this call returns the just-set value (A.1.a).
        mirroredPlayWhenReady = playWhenReady
        if (castBridge.isConnected()) {
            // Local Exo stays paused while casting (the bridge already
            // paused it at session-CONNECTED). Drive the receiver only.
            castBridge.setPlayWhenReady(playWhenReady)
        } else {
            if (playWhenReady && musicService.resumeLiveAtEdge) {
                musicService.seekToLiveEdge()
            }
            musicService.playWhenReady = playWhenReady
        }
        callback.resolve(null)
    }

    /**
     * Synchronous TurboModule getter (A.1.a). Reads from the volatile mirror
     * — see the `Sync getter mirrors` block. Throws via `IllegalStateException`
     * (surfaced as a JS exception by codegen) if the player has not been
     * initialized, mirroring the Promise-rejecting behaviour of the previous
     * async signature.
     */
    override fun getPlayWhenReady(): Boolean {
        if (!isServiceBound) {
            throw IllegalStateException(
                "The player is not initialized. Call setupPlayer first."
            )
        }
        return mirroredPlayWhenReady
    }

    override fun getTrack(index: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        val indexInt = index.toInt()
        if (indexInt >= 0 && indexInt < musicService.tracks.size) {
            callback.resolve(Arguments.fromBundle(musicService.tracks[indexInt].originalItem))
        } else {
            callback.resolve(null)
        }
    }

    /**
     * Synchronous TurboModule getter (A.1.a follow-up). Returns a fresh
     * `WritableArray` built from [mirroredQueueBundles] on each call so
     * mutation on the JS side doesn't leak back into the mirror.
     */
    override fun getQueue(): WritableArray {
        if (!isServiceBound) {
            throw IllegalStateException(
                "The player is not initialized. Call setupPlayer first."
            )
        }
        return Arguments.fromList(mirroredQueueBundles)
    }

    override fun setQueue(data: ReadableArray?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        try {
            musicService.clear()
            musicService.add(readableArrayToTrackList(data))
            refreshQueueMirror()
            callback.resolve(null)
        } catch (exception: Exception) {
            rejectWithException(callback, exception)
        }
    }

    /**
     * Synchronous TurboModule getter (A.1.a). Reads from the volatile mirror.
     * Returns `null` when there is no active track or when setup has not
     * completed (matching the historical async behaviour, which resolved
     * `null` for an empty queue).
     */
    override fun getActiveTrackIndex(): Double? {
        if (!isServiceBound) {
            throw IllegalStateException(
                "The player is not initialized. Call setupPlayer first."
            )
        }
        // Codegen maps `number | undefined` to `Double?` on Android (RN's
        // bridge uses `double` for all numeric scalars). The internal mirror
        // stays Int; we widen at the API boundary.
        return if (mirroredQueueSize == 0 || mirroredActiveTrackIndex < 0) {
            null
        } else {
            mirroredActiveTrackIndex.toDouble()
        }
    }

    override fun getActiveTrack(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        callback.resolve(
            musicService.currentTrack?.let {
                Arguments.fromBundle(it.originalItem)
            }
        )
    }

    /**
     * Synchronous TurboModule getter (A.1.a follow-up). Reads from the
     * progress mirrors that the 250 ms tick + state-change collector
     * keep up to date. Staleness window: ≤ 250 ms.
     */
    override fun getProgress(): WritableMap {
        if (!isServiceBound) {
            throw IllegalStateException(
                "The player is not initialized. Call setupPlayer first."
            )
        }
        val map = Arguments.createMap()
        map.putDouble("position", mirroredPositionSec)
        map.putDouble("duration", mirroredDurationSec)
        map.putDouble("buffered", mirroredBufferedSec)
        return map
    }

    /**
     * Synchronous TurboModule getter. Returns `true` iff the cached
     * state name equals `State.Playing.state`. Drives the JS-side
     * `isPlaying()` helper used by gesture/render hot paths.
     */
    override fun isPlaying(): Boolean {
        if (!isServiceBound) {
            throw IllegalStateException(
                "The player is not initialized. Call setupPlayer first."
            )
        }
        return mirroredPlayerStateName == State.Playing.state
    }

    override fun getPlaybackState(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        callback.resolve(Arguments.fromBundle(musicService.getPlayerStateBundle(musicService.state)))
    }

    override fun acquireWakeLock(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        musicService.acquireWakeLock()
        callback.resolve(null)
    }

    override fun abandonWakeLock(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        musicService.abandonWakeLock()
        callback.resolve(null)
    }

    // ---------------------------------------------------------------------
    // Audio cache (C1)
    // Modified 2026-05-07 for react-native-tapedeck: add cache lifecycle
    // bridge methods backed by AudioCacheManager + ExoPlayer SimpleCache.
    // ---------------------------------------------------------------------

    override fun configureAudioCache(config: ReadableMap?, callback: Promise) = launchInScope(callback) {
        if (config == null) {
            AudioCacheManager.disable()
            callback.resolve(null)
            return@launchInScope
        }
        val maxBytes = if (config.hasKey("maxBytes")) config.getDouble("maxBytes").toLong() else 0L
        val directory = if (config.hasKey("directory")) config.getString("directory") else null
        try {
            AudioCacheManager.configure(context, maxBytes, directory)
            callback.resolve(null)
        } catch (e: Exception) {
            callback.reject("cache_configure_failed", e)
        }
    }

    override fun prefetch(url: String, cacheKey: String, callback: Promise) = launchInScope(callback) {
        try {
            withContext(Dispatchers.IO) {
                AudioCacheManager.prefetch(url, cacheKey)
            }
            callback.resolve(null)
        } catch (e: Exception) {
            callback.reject("prefetch_failed", e)
        }
    }

    override fun evictFromCache(url: String, callback: Promise) = launchInScope(callback) {
        try {
            withContext(Dispatchers.IO) { AudioCacheManager.evict(url) }
            callback.resolve(null)
        } catch (e: Exception) {
            callback.reject("evict_failed", e)
        }
    }

    override fun clearCache(callback: Promise) = launchInScope(callback) {
        try {
            withContext(Dispatchers.IO) { AudioCacheManager.clear(context) }
            callback.resolve(null)
        } catch (e: Exception) {
            callback.reject("clear_failed", e)
        }
    }

    override fun getCacheStats(callback: Promise) = launchInScope(callback) {
        val map = AudioCacheManager.stats()
        val out = Arguments.createMap()
        out.putDouble("bytesUsed", (map["bytesUsed"] as Long).toDouble())
        out.putInt("itemCount", map["itemCount"] as Int)
        out.putInt("hits", map["hits"] as Int)
        out.putInt("misses", map["misses"] as Int)
        callback.resolve(out)
    }

    override fun validateOnStartCommandIntent(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        callback.resolve(musicService.onStartCommandIntentValid)
    }

    // MARK: - Progress Sync (PR 4 — per-track position cache)
    //
    // Persistence lives in a single SharedPreferences file
    // (`com.homerstreetlabs.tapedeck.progressSync`) keyed by `trackId`,
    // value a serialised JSON object `{positionSec, durationSec, updatedAt}`.
    // SharedPreferences is the right primitive for this workload — it
    // commits asynchronously, survives process death, and stays cheap
    // for the ≤ 100-entry working set apps typically have. The HTTP
    // POSTs themselves live in the JS scheduler (`src/progressSync.ts`).

    override fun progressSyncPersist(
        trackId: String,
        positionSec: Double,
        durationSec: Double,
        callback: Promise,
    ) = launchInScope(callback) {
        try {
            val prefs = progressSyncPrefs()
            val json = org.json.JSONObject().apply {
                put("positionSec", positionSec)
                put("durationSec", durationSec)
                put("updatedAt", System.currentTimeMillis().toDouble())
            }
            prefs.edit().putString(trackId, json.toString()).apply()
            callback.resolve(null)
        } catch (e: Exception) {
            callback.reject("progress_sync_persist_failed", e)
        }
    }

    override fun progressSyncGetPersisted(trackId: String, callback: Promise) = launchInScope(callback) {
        try {
            val prefs = progressSyncPrefs()
            val raw = prefs.getString(trackId, null)
            if (raw == null) {
                callback.resolve(null)
                return@launchInScope
            }
            val json = org.json.JSONObject(raw)
            val out = Arguments.createMap()
            out.putDouble("positionSec", json.optDouble("positionSec", 0.0))
            out.putDouble("durationSec", json.optDouble("durationSec", 0.0))
            out.putDouble("updatedAt", json.optDouble("updatedAt", 0.0))
            callback.resolve(out)
        } catch (e: Exception) {
            // Malformed entry — treat as missing rather than rejecting,
            // so app code doesn't have to guard the read.
            callback.resolve(null)
        }
    }

    override fun progressSyncClearPersisted(trackId: String?, callback: Promise) = launchInScope(callback) {
        try {
            val prefs = progressSyncPrefs()
            if (trackId == null) {
                prefs.edit().clear().apply()
            } else {
                prefs.edit().remove(trackId).apply()
            }
            callback.resolve(null)
        } catch (e: Exception) {
            callback.reject("progress_sync_clear_failed", e)
        }
    }

    private fun progressSyncPrefs(): android.content.SharedPreferences =
        context.getSharedPreferences(
            "com.homerstreetlabs.tapedeck.progressSync",
            android.content.Context.MODE_PRIVATE,
        )

    // MARK: - Preloading API (B3)

    override fun preloadNext(count: Double, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        musicService.preloadNext(count.toInt())
        callback.resolve(null)
    }

    override fun cancelPreload(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        musicService.cancelPreload()
        callback.resolve(null)
    }

    // AirPlay (B2). AirPlay is an Apple-only routing protocol; on Android we
    // reject with a clear, machine-readable code so JS callers can branch.
    override fun presentAirPlayPicker(callback: Promise) {
        callback.reject("airplay_unsupported", "AirPlay is not supported on Android")
    }

    /* ****************************** Audio Route ****************************** */

    /**
     * Sync TurboModule getter — returns the active output devices from
     * the AudioRouteMonitor mirror.
     */
    override fun getAudioRoute(): WritableArray {
        val list = audioRouteMonitor.snapshotOutputs()
        val arr = Arguments.createArray()
        list.forEach { arr.pushMap(Arguments.fromBundle(it)) }
        return arr
    }

    /**
     * Async variant — re-queries the system and returns inputs + outputs.
     */
    override fun getAudioRouteAsync(callback: Promise) {
        try {
            callback.resolve(Arguments.fromBundle(audioRouteMonitor.snapshotFull()))
        } catch (e: Exception) {
            callback.reject("audio_route_failed", e)
        }
    }

    /* ****************************** Cast ****************************** */

    override fun castGetState(callback: Promise) = launchInScope(callback) {
        try {
            callback.resolve(castBridge.getState())
        } catch (t: Throwable) {
            callback.resolve("no-devices")
        }
    }

    override fun castGetDevices(callback: Promise) = launchInScope(callback) {
        try {
            callback.resolve(castBridge.getDevices())
        } catch (t: Throwable) {
            callback.resolve(Arguments.createArray())
        }
    }

    override fun castConnect(deviceId: String, callback: Promise) = launchInScope(callback) {
        // Programmatic connect is not part of the Cast SDK's stable surface;
        // the framework drives the picker via MediaRouteButton. We expose the
        // method so the JS API is symmetric across platforms and resolve with
        // a clear rejection if Cast is unavailable.
        try {
            if (castBridge.connect(deviceId)) {
                callback.resolve(null)
            } else {
                callback.reject(
                    "cast_unavailable",
                    "Cast is unavailable. Use <CastButton/> to present the system picker."
                )
            }
        } catch (t: Throwable) {
            callback.reject("cast_error", t.message ?: "unknown cast error")
        }
    }

    override fun castDisconnect(callback: Promise) = launchInScope(callback) {
        try {
            castBridge.disconnect()
            callback.resolve(null)
        } catch (t: Throwable) {
            callback.resolve(null)
        }
    }

    // ----------------------------------------------------------------------
    // Browse-tree bridge (D1a — Android Auto foundation).
    //
    // The resolver function lives in JS. These methods only carry messages
    // between JS and `RNTapedeckBrowserService`. See the IPC contract in
    // `src/NativeTrackPlayer.ts`.
    // ----------------------------------------------------------------------

    override fun setBrowseTree(rootId: String, callback: Promise) = launchInScope(callback) {
        // Persists the root id so Android Auto can browse after a process
        // kill, before JS runs again.
        com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService.setBrowseRoot(context, rootId)
        callback.resolve(null)
    }

    override fun clearBrowseTree(callback: Promise) = launchInScope(callback) {
        // Also deletes the persisted root id and children snapshot.
        com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService.setBrowseRoot(context, null)
        callback.resolve(null)
    }

    override fun getBrowseTreeInfo(callback: Promise) {
        // The in-memory root id is always persisted too; after a process
        // kill only the persisted one exists.
        val rootId = com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService
            .effectiveRootId(context)
        callback.resolve(Arguments.createMap().apply {
            putBoolean("hasPersistedTree", rootId != null)
            if (rootId != null) {
                putString("rootId", rootId)
                com.homerstreetlabs.tapedeck.auto.BrowseStore.publishCount(context)
                    ?.let { putInt("publishCount", it) }
            }
        })
    }

    override fun provideBrowseChildren(requestId: Double, children: ReadableArray) {
        // `requestId` arrives as a double because the RN bridge marshals
        // all numbers as doubles.
        val bundles = ArrayList<Bundle>()
        val list = Arguments.toList(children)
        if (list != null) {
            for (item in list) {
                if (item is Bundle) bundles.add(item)
            }
        }
        val items = com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService
            .nodesToMediaItems(context, bundles)
        com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService
            .deliverChildren(requestId.toInt(), items)
    }

    // CarPlay tabs (D2a) — iOS-only feature; on Android we reject with a
    // clear, machine-readable code so JS callers can branch. The JS-side
    // `setCarPlayTabs` wrapper in `src/trackPlayer.ts` short-circuits this
    // reject before it ever reaches the bridge, but we still implement it
    // here so the TurboModule spec is satisfied and the codegen-generated
    // abstract class is non-abstract.
    override fun setCarPlayTabs(tabs: ReadableArray, callback: Promise) {
        callback.reject("carplay_unsupported", "Not supported")
    }

    // ----- Sleep timer API -----

    override fun setSleepTimer(mode: ReadableMap?, callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope

        // Always cancel any existing timer first (also restores volume).
        cancelSleepTimerInternal(restoreVolume = true)

        if (mode == null) {
            callback.resolve(null)
            return@launchInScope
        }

        val type = if (mode.hasKey("type")) mode.getString("type") else null
        when (type) {
            "duration" -> {
                if (!mode.hasKey("ms") || mode.isNull("ms")) {
                    callback.reject(
                        "invalid_sleep_timer_mode",
                        "Sleep timer duration: `ms` is required"
                    )
                    return@launchInScope
                }
                val ms = mode.getDouble("ms").toLong()
                if (ms <= 0L) {
                    callback.reject(
                        "invalid_sleep_timer_mode",
                        "Sleep timer duration: `ms` must be > 0"
                    )
                    return@launchInScope
                }
                val rawFade = if (mode.hasKey("fadeMs") && !mode.isNull("fadeMs")) mode.getDouble("fadeMs").toLong() else 0L
                val fadeMs = rawFade.coerceIn(0L, ms)
                armDurationTimer(ms, fadeMs)
                callback.resolve(null)
            }
            "endOfTrack" -> {
                val tracksRemaining = if (mode.hasKey("tracksRemaining") && !mode.isNull("tracksRemaining")) {
                    mode.getDouble("tracksRemaining").toInt().coerceAtLeast(1)
                } else 1
                val fadeMs = if (mode.hasKey("fadeMs") && !mode.isNull("fadeMs")) mode.getDouble("fadeMs").toLong().coerceAtLeast(0L) else 0L
                armEndOfTrackTimer(tracksRemaining, fadeMs)
                callback.resolve(null)
            }
            else -> {
                callback.reject(
                    "invalid_sleep_timer_mode",
                    "Sleep timer mode `type` must be 'duration' or 'endOfTrack'"
                )
            }
        }
    }

    override fun getSleepTimer(callback: Promise) = launchInScope(callback) {
        if (verifyServiceBoundOrReject(callback)) return@launchInScope
        val kind = sleepTimerKind
        if (kind == null) {
            val bundle = Bundle().apply { putBoolean("active", false) }
            callback.resolve(Arguments.fromBundle(bundle))
            return@launchInScope
        }
        val bundle = Bundle().apply { putBoolean("active", true) }
        val modeBundle = Bundle()
        when (kind) {
            is SleepTimerKind.Duration -> {
                modeBundle.putString("type", "duration")
                modeBundle.putDouble("ms", kind.ms.toDouble())
                if (kind.fadeMs > 0L) modeBundle.putDouble("fadeMs", kind.fadeMs.toDouble())
                val elapsed = System.currentTimeMillis() - sleepTimerArmedAtMs
                bundle.putDouble("remainingMs", (sleepTimerDurationMs - elapsed).coerceAtLeast(0L).toDouble())
            }
            is SleepTimerKind.EndOfTrack -> {
                modeBundle.putString("type", "endOfTrack")
                modeBundle.putDouble(
                    "tracksRemaining",
                    (kind.tracksRemaining - sleepTimerTracksElapsed).coerceAtLeast(1).toDouble()
                )
                if (kind.fadeMs > 0L) modeBundle.putDouble("fadeMs", kind.fadeMs.toDouble())
            }
        }
        bundle.putBundle("mode", modeBundle)
        callback.resolve(Arguments.fromBundle(bundle))
    }

    private fun armDurationTimer(ms: Long, fadeMs: Long) {
        sleepTimerKind = SleepTimerKind.Duration(ms, fadeMs)
        sleepTimerArmedAtMs = System.currentTimeMillis()
        sleepTimerDurationMs = ms
        sleepTimerOriginalVolume = musicService.getVolume()
        sleepTimerTracksElapsed = 0

        sleepTimerCountdownJob = scope.launch {
            try {
                if (fadeMs > 0L) {
                    delay((ms - fadeMs).coerceAtLeast(0L))
                    if (!isActive) return@launch
                    startFade(fadeMs)
                    delay(fadeMs)
                } else {
                    delay(ms)
                }
                if (!isActive) return@launch
                expireSleepTimer()
            } catch (_: Throwable) { /* cancellation is fine */ }
        }

        startSleepTimerTick()
    }

    private fun armEndOfTrackTimer(tracksRemaining: Int, fadeMs: Long) {
        sleepTimerKind = SleepTimerKind.EndOfTrack(tracksRemaining, fadeMs)
        sleepTimerArmedAtMs = System.currentTimeMillis()
        sleepTimerOriginalVolume = musicService.getVolume()
        sleepTimerTracksElapsed = 0

        // Hook onto the kotlin-audio audioItemTransition flow, which is
        // ultimately driven by Player.Listener.onMediaItemTransition.
        sleepTimerTransitionJob?.cancel()
        sleepTimerTransitionJob = scope.launch {
            try {
                // The flow replays its latest transition to a new
                // collector. That transition happened before the timer was
                // armed, so skip it: otherwise a timer armed for the end
                // of the current track would expire immediately.
                val transitions = musicService.event.audioItemTransition
                transitions.drop(transitions.replayCache.size).collect { reason ->
                    // A repeat-one loop counts as the end of the track, so
                    // a timer armed on a repeating track still fires.
                    if (reason == null) return@collect
                    sleepTimerTracksElapsed += 1
                    val kind = sleepTimerKind as? SleepTimerKind.EndOfTrack ?: return@collect
                    if (sleepTimerTracksElapsed >= kind.tracksRemaining) {
                        expireSleepTimer()
                    } else if (kind.fadeMs > 0L &&
                        kind.tracksRemaining - sleepTimerTracksElapsed == 1) {
                        scheduleEndOfTrackFade(kind.fadeMs)
                    }
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }

        startSleepTimerTick()

        // If we're armed with tracksRemaining=1 and a fade, schedule the
        // fade based on current track's remaining duration.
        if (tracksRemaining == 1 && fadeMs > 0L) {
            scheduleEndOfTrackFade(fadeMs)
        }
    }

    private fun scheduleEndOfTrackFade(fadeMs: Long) {
        sleepTimerEndOfTrackFadeJob?.cancel()
        sleepTimerEndOfTrackFadeJob = scope.launch {
            try {
                val durationMs = (musicService.getDurationInSeconds() * 1000).toLong()
                val positionMs = (musicService.getPositionInSeconds() * 1000).toLong()
                if (durationMs <= 0L) return@launch
                val remainingMs = (durationMs - positionMs).coerceAtLeast(0L)
                val fadeDelayMs = (remainingMs - fadeMs).coerceAtLeast(0L)
                delay(fadeDelayMs)
                if (!isActive) return@launch
                startFade(fadeMs)
            } catch (_: Throwable) { /* cancellation is fine */ }
        }
    }

    private fun startFade(fadeMs: Long) {
        sleepTimerFadeJob?.cancel()
        val original = sleepTimerOriginalVolume
        sleepTimerFadeJob = scope.launch {
            try {
                val stepMs = 33L // ~30Hz
                val started = System.currentTimeMillis()
                while (isActive) {
                    val elapsed = (System.currentTimeMillis() - started)
                        .coerceIn(0L, fadeMs)
                    val progress = if (fadeMs == 0L) 1.0 else elapsed.toDouble() / fadeMs.toDouble()
                    val inv = 1.0 - progress
                    val mult = (inv * inv).coerceIn(0.0, 1.0)
                    musicService.setVolume((original * mult).toFloat())
                    if (elapsed >= fadeMs) break
                    delay(stepMs)
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }
    }

    private fun startSleepTimerTick() {
        sleepTimerTickJob?.cancel()
        sleepTimerTickJob = scope.launch {
            try {
                while (isActive && sleepTimerKind != null) {
                    emitSleepTimerTick()
                    delay(1000)
                }
            } catch (_: Throwable) { /* cancellation is fine */ }
        }
    }

    private fun emitSleepTimerTick() {
        val kind = sleepTimerKind ?: return
        val map = Arguments.createMap()
        val modeMap = Arguments.createMap()
        when (kind) {
            is SleepTimerKind.Duration -> {
                modeMap.putString("type", "duration")
                modeMap.putDouble("ms", kind.ms.toDouble())
                if (kind.fadeMs > 0L) modeMap.putDouble("fadeMs", kind.fadeMs.toDouble())
                val elapsed = System.currentTimeMillis() - sleepTimerArmedAtMs
                map.putDouble("remainingMs", (sleepTimerDurationMs - elapsed).coerceAtLeast(0L).toDouble())
            }
            is SleepTimerKind.EndOfTrack -> {
                modeMap.putString("type", "endOfTrack")
                modeMap.putDouble(
                    "tracksRemaining",
                    (kind.tracksRemaining - sleepTimerTracksElapsed).coerceAtLeast(1).toDouble()
                )
                if (kind.fadeMs > 0L) modeMap.putDouble("fadeMs", kind.fadeMs.toDouble())
            }
        }
        map.putMap("mode", modeMap)
        context.getJSModule(com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("sleep-timer-tick", map)
    }

    private fun expireSleepTimer() {
        val kind = sleepTimerKind ?: return
        val map = Arguments.createMap()
        val modeMap = Arguments.createMap()
        when (kind) {
            is SleepTimerKind.Duration -> {
                modeMap.putString("type", "duration")
                modeMap.putDouble("ms", kind.ms.toDouble())
                if (kind.fadeMs > 0L) modeMap.putDouble("fadeMs", kind.fadeMs.toDouble())
            }
            is SleepTimerKind.EndOfTrack -> {
                modeMap.putString("type", "endOfTrack")
                modeMap.putDouble("tracksRemaining", kind.tracksRemaining.toDouble())
                if (kind.fadeMs > 0L) modeMap.putDouble("fadeMs", kind.fadeMs.toDouble())
            }
        }
        map.putMap("mode", modeMap)
        context.getJSModule(com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit("sleep-timer-expired", map)

        // Pause via existing path.
        musicService.pause()
        // Restore pre-fade volume so subsequent play() isn't silent.
        val original = sleepTimerOriginalVolume
        cancelSleepTimerInternal(restoreVolume = false)
        musicService.setVolume(original)
    }

    private fun cancelSleepTimerInternal(restoreVolume: Boolean) {
        sleepTimerCountdownJob?.cancel(); sleepTimerCountdownJob = null
        sleepTimerTickJob?.cancel(); sleepTimerTickJob = null
        sleepTimerFadeJob?.cancel(); sleepTimerFadeJob = null
        sleepTimerTransitionJob?.cancel(); sleepTimerTransitionJob = null
        sleepTimerEndOfTrackFadeJob?.cancel(); sleepTimerEndOfTrackFadeJob = null
        if (restoreVolume && sleepTimerKind != null && ::musicService.isInitialized) {
            musicService.setVolume(sleepTimerOriginalVolume)
        }
        sleepTimerKind = null
        sleepTimerArmedAtMs = 0L
        sleepTimerDurationMs = 0L
        sleepTimerTracksElapsed = 0
    }

    // Bridgeless interop layer tries to pass the `Job` from `scope.launch` to the JS side
    // which causes an exception. We can work around this using a wrapper.
    //
    // `scope` is a MainScope with no exception handler, so anything that
    // escapes `block` would crash the app. Catch it here instead: log it
    // and, when the call has a promise, reject that promise so JS sees
    // the failure. A promise that was already settled ignores the extra
    // rejection.
    private fun launchInScope(promise: Promise? = null, block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (throwable: Throwable) {
                Timber.e(throwable, "Unhandled error in a TrackPlayer call")
                if (promise != null) {
                    if (throwable is RejectionException) {
                        promise.reject(throwable.code, throwable)
                    } else {
                        promise.reject(
                            "runtime_exception",
                            throwable.message ?: throwable.toString(),
                            throwable
                        )
                    }
                }
            }
        }
    }
}
