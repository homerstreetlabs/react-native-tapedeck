// Modified 2026-05-08 for react-native-tapedeck: add Preloading API (B3) —
// cellularPreload + preload key, preloadNext/cancelPreload helpers; and D1a —
// expose the MediaSessionCompat.Token derived from the Media3 MediaLibrarySession
// platform token so RNTapedeckBrowserService (Android Auto foundation) can
// attach it via setSessionToken.
// Modified 2026-05-10 for react-native-tapedeck: clarify preloadNext docs to
// reflect the bumped DefaultLoadControl forward-buffer (B3 follow-up) — the
// LoadControl is now what makes preloadNext actually warm bytes for the next
// queued items, since the queue is already given to ExoPlayer via setMediaItems.
// Modified 2026-05-10 for react-native-tapedeck: document the precedence
// between `setupPlayer({ cacheConfig: { maxCacheSize } })` (legacy) and
// `configureAudioCache({ maxBytes })` (modern API). Reconciliation lives in
// `kotlinaudio.players.components.Cache` which now delegates to
// `AudioCacheManager`. C1 follow-up.
// Apache License 2.0 — Modified 2026-05-11 for react-native-tapedeck:
// adopt Media3 1.8.0's `DefaultPreloadManager` for the preloading API
// (B3 follow-up). `preloadNext(count)` now wires each upcoming track
// into a real per-track preload session with byte-accurate progress
// (read from the shared `SimpleCache`) and `cancelPreload()` actually
// aborts in-flight fetches. The optimistic-emission code path is gone.
package com.homerstreetlabs.tapedeck.service

import android.annotation.SuppressLint
import android.app.*
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.graphics.Bitmap
import android.net.Uri
import android.os.Binder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.MediaStore
import android.provider.Settings
import android.view.KeyEvent
import androidx.annotation.MainThread
import androidx.annotation.OptIn
import androidx.annotation.RequiresApi
import androidx.media.utils.MediaConstants
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.util.Util
import androidx.media3.session.CacheBitmapLoader
import androidx.media3.session.LibraryResult
import androidx.media3.common.MediaItem
import androidx.media3.common.Rating
import androidx.media3.common.util.BitmapLoader
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.session.CommandButton
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionCommands
import androidx.media3.session.SessionResult
import com.homerstreetlabs.kotlinaudio.models.*
import com.homerstreetlabs.kotlinaudio.players.QueuedAudioPlayer
import com.homerstreetlabs.kotlinaudio.players.components.MediaFactory
import com.homerstreetlabs.tapedeck.HeadlessJsMediaService
import com.homerstreetlabs.tapedeck.auto.BrowseStore
import com.homerstreetlabs.tapedeck.cache.AudioCacheManager
import com.homerstreetlabs.tapedeck.cache.Media3PreloadController
import com.homerstreetlabs.tapedeck.extensions.NumberExt.Companion.toMilliseconds
import com.homerstreetlabs.tapedeck.extensions.NumberExt.Companion.toSeconds
import com.homerstreetlabs.tapedeck.extensions.asLibState
import com.homerstreetlabs.tapedeck.extensions.find
import com.homerstreetlabs.tapedeck.model.MetadataAdapter
import com.homerstreetlabs.tapedeck.model.PlaybackMetadata
import com.homerstreetlabs.tapedeck.model.Track
import com.homerstreetlabs.tapedeck.model.TrackAudioItem
import com.homerstreetlabs.tapedeck.module.MusicEvents
import com.homerstreetlabs.tapedeck.module.MusicEvents.Companion.METADATA_PAYLOAD_KEY
import com.homerstreetlabs.tapedeck.utils.BundleUtils
import com.homerstreetlabs.tapedeck.utils.BundleUtils.setRating
import com.homerstreetlabs.tapedeck.utils.CoilBitmapLoader
import com.homerstreetlabs.tapedeck.utils.Cp1252
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.flow
import timber.log.Timber
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.TimeUnit
import kotlin.system.exitProcess

@OptIn(UnstableApi::class)
@MainThread
class MusicService : HeadlessJsMediaService() {
    private lateinit var player: QueuedAudioPlayer
    private lateinit var sessionPlayer: NowPlayingPlayer
    private val binder = MusicBinder()
    private val scope = MainScope()
    private lateinit var fakePlayer: ExoPlayer
    private lateinit var mediaSession: MediaLibrarySession
    private var progressUpdateJob: Job? = null
    private var sessionCommands: SessionCommands? = null
    private var playerCommands: Player.Commands? = null
    private var customLayout: List<CommandButton> = listOf()
    private var lastWake: Long = 0
    /**
     * Set by the module while it is bound. A remote command the player
     * carries out itself goes to the receiver while one is connected, as
     * the same call from JS does.
     */
    var remoteCastTarget: RemoteCastTarget? = null

    var onStartCommandIntentValid: Boolean = true

    fun acquireWakeLock() {
        acquireWakeLockNow(this)
    }

    fun abandonWakeLock() {
        sWakeLock?.release()
    }

    fun getBitmapLoader(): BitmapLoader {
        return mediaSession.bitmapLoader
    }

    fun getCurrentBitmap(): ListenableFuture<Bitmap>? {
        return player.exoPlayer.currentMediaItem?.mediaMetadata?.let {
            mediaSession.bitmapLoader.loadBitmapFromMetadata(
                it
            )
        }
    }

    @ExperimentalCoroutinesApi
    override fun onCreate() {
        if (claimDebugLogTree()) Timber.plant(object : Timber.DebugTree() {
            override fun createStackElementTag(element: StackTraceElement): String? {
                return "RNTP-${element.className}:${element.methodName}"
            }
        })
        fakePlayer = ExoPlayer.Builder(this).build()
        val openAppIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            // Add the Uri data so apps can identify that it was a notification click
            data = Uri.parse("trackplayer://notification.click")
            action = Intent.ACTION_VIEW
        }
        mediaSession = MediaLibrarySession.Builder(this, NowPlayingPlayer(fakePlayer),
            InnerMediaSessionCallback()
        )
            .setBitmapLoader(CacheBitmapLoader(CoilBitmapLoader(this)))
            // https://github.com/androidx/media/issues/1218
            .setSessionActivity(
                PendingIntent.getActivity(
                    this,
                    0,
                    openAppIntent,
                    getPendingIntentFlags()
                )
            )
            .build()
        // D1a: expose the legacy MediaSessionCompat.Token so
        // RNTapedeckBrowserService can call setSessionToken(...). The
        // Media3 MediaLibrarySession exposes its platform token via
        // getPlatformToken(); we wrap it for the legacy compat surface that
        // MediaBrowserServiceCompat consumes.
        try {
            val platformToken = mediaSession.platformToken
            compatSessionToken = android.support.v4.media.session.MediaSessionCompat.Token.fromToken(platformToken)
            // Notify any already-running browser service so it can attach.
            com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService.setRootId(
                com.homerstreetlabs.tapedeck.auto.RNTapedeckBrowserService.currentRootId
            )
        } catch (t: Throwable) {
            Timber.w(t, "Failed to publish MediaSessionCompat.Token for Auto")
        }
        super.onCreate()
        JsRemoteListeners.addReportObserver(onJsListenersReported)
        setListener(object : MediaSessionService.Listener {
            @RequiresApi(Build.VERSION_CODES.S)
            override fun onForegroundServiceStartNotAllowedException() {
                Timber.w("Foreground service start not allowed")
                onForegroundServiceStartRefused()
            }
        })
    }

    /**
     * Debug logging: whether onCreate should plant the debug tree. True at
     * most once per process, and only when the host app is debuggable.
     * onCreate runs again every time the service is recreated, which used
     * to stack up a new tree each time, and it used to log in release
     * builds too. The app's debuggable flag is used rather than this
     * library's BuildConfig.DEBUG, which follows the library's own build
     * type and not the app's.
     */
    private fun claimDebugLogTree(): Boolean {
        synchronized(MusicService::class.java) {
            if (debugLogTreePlanted) return false
            debugLogTreePlanted = true
        }
        return (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    }

    enum class AppKilledPlaybackBehavior(val string: String) {
        CONTINUE_PLAYBACK("continue-playback"),
        PAUSE_PLAYBACK("pause-playback"),
        STOP_PLAYBACK_AND_REMOVE_NOTIFICATION("stop-playback-and-remove-notification")
    }

    private var appKilledPlaybackBehavior =
        AppKilledPlaybackBehavior.STOP_PLAYBACK_AND_REMOVE_NOTIFICATION

    // Preloading (B3): when false, preloadNext() short-circuits over metered
    // networks and emits PreloadFailed reason='cellular-blocked'. When true,
    // the host app accepts the App Store / data-cost risk.
    var cellularPreload: Boolean = false

    // Live resume behaviour: when true (`liveResumeBehavior: 'live-edge'`),
    // play() first snaps a live item to the live edge so resuming a radio
    // station gives you what's on air now rather than replaying audio
    // buffered while paused. Default false ('position').
    var resumeLiveAtEdge: Boolean = false

    // Indices of tracks for which a preload has been requested in this lifecycle.
    // Used to dedupe repeated preloadNext() calls (idempotency). Mirrors the
    // active-rank set in [preloadController]; we keep the local set so dedupe
    // works even before [preloadController] is lazily created.
    private val preloadedIndices: MutableSet<Int> = mutableSetOf()

    // Media3 1.8.0 preloader. Lazily created on the first non-blocked
    // [preloadNext] call so apps that never preload pay no native cost.
    // Lifecycle: released from [onDestroy]. See [Media3PreloadController].
    private var preloadController: Media3PreloadController? = null

    val tracks: List<Track>
        get() = player.items.map { (it as TrackAudioItem).track }

    val currentTrack: Track?
        get() {
            return (player.currentItem as TrackAudioItem?)?.track
        }

    val state
        get() = player.playerState

    var ratingType: Int
        get() = player.ratingType
        set(value) {
            player.ratingType = value
        }

    val playbackError
        get() = player.playbackError

    val event
        get() = player.playerEventHolder

    var playWhenReady: Boolean
        get() = player.playWhenReady
        set(value) {
            player.playWhenReady = value
        }

    private var latestOptions: Bundle? = null
    private var commandStarted = false
    private var needsFirstForegroundStart = true

    /**
     * Stream-driven metadata merger toggle (default `true`). When `true`,
     * `onCommonMetadata` / `onTimedMetadata` payloads are merged into
     * the active queue item in place, pushed to the MediaSession (which
     * drives lock-screen / notification / Android Auto), and surfaced
     * via a [MusicEvents.MEDIA_METADATA_CHANGED] JS event. When `false`
     * the raw `MetadataCommonReceived` / `MetadataTimedReceived` events
     * still fire — apps can do their own merging or scrobble unmodified
     * stream payloads — but the active item and system UI are left
     * alone.
     */
    private var mergeStreamMetadata: Boolean = true

    /**
     * Highest position (ms) reported for the current live item, or -1.
     * While a live stream rebuffers, the raw position can step back a few
     * seconds; progress events and getProgress report this high-water
     * mark instead so a live position never runs backwards. Reset by
     * [resetLivePosition] on seeks, item changes, stop and clear.
     */
    private var liveHighWaterMs: Long = -1L

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        onStartCommandIntentValid = intent != null
        Timber.d("onStartCommand: ${intent?.action}, ${intent?.`package`}")
        if (!commandStarted) {
            commandStarted = true
            // Hands a media button to onMediaButtonEvent, so it must not be
            // handled here as well: a toggle would play and then pause.
            super.onStartCommand(intent, flags, startId)
        } else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            // Later starts skip the session. Below Android 13 they carry a
            // media button, for one on every notification button press.
            onMediaKeyEvent(intent)
        }
        return START_STICKY
    }

    @MainThread
    fun setupPlayer(playerOptions: Bundle?) {
        if (this::player.isInitialized) {
            Timber.d("Player was initialized previously. Preventing reinitialization.")
            return
        }
        Timber.d("Setting up player")
        val options = PlayerOptions(
            alwaysShowNext = playerOptions?.getBoolean(ALWAYS_SHOW_NEXT, true) ?: true,
            audioContentType = when (playerOptions?.getString(ANDROID_AUDIO_CONTENT_TYPE)) {
                "music" -> C.AUDIO_CONTENT_TYPE_MUSIC
                "speech" -> C.AUDIO_CONTENT_TYPE_SPEECH
                "sonification" -> C.AUDIO_CONTENT_TYPE_SONIFICATION
                "movie" -> C.AUDIO_CONTENT_TYPE_MOVIE
                "unknown" -> C.AUDIO_CONTENT_TYPE_UNKNOWN
                else -> C.AUDIO_CONTENT_TYPE_MUSIC
            },
            bufferOptions = BufferOptions(
                playerOptions?.getDouble(MIN_BUFFER_KEY)?.toMilliseconds()?.toInt(),
                playerOptions?.getDouble(MAX_BUFFER_KEY)?.toMilliseconds()?.toInt(),
                playerOptions?.getDouble(PLAY_BUFFER_KEY)?.toMilliseconds()?.toInt(),
                playerOptions?.getDouble(BACK_BUFFER_KEY)?.toMilliseconds()?.toInt(),
            ),
            // Cache size: kotlin-audio's `cacheSizeKb` flows into
            // `Cache.initCache(...)`, which is now a shim over
            // `AudioCacheManager`. Precedence (C1 follow-up):
            //   1. `configureAudioCache({ maxBytes })` — modern API,
            //      authoritative when both are set.
            //   2. `setupPlayer({ cacheConfig: { maxCacheSize } })` —
            //      legacy API; honoured only when (1) hasn't run.
            // Reconciliation lives in `Cache.initCache`. We still pass
            // the legacy value through so reconciliation has the
            // information it needs.
            cacheSizeKb = playerOptions?.getDouble(MAX_CACHE_SIZE_KEY)?.toLong() ?: 0,
            // cellularPreload propagates to the preload helpers below. We do
            // NOT pass it down to kotlin-audio's PlayerOptions to avoid binary
            // breaking changes; it is consulted directly in preloadNext().
            handleAudioBecomingNoisy = playerOptions?.getBoolean(HANDLE_NOISY, true) ?: true,
            handleAudioFocus = playerOptions?.getBoolean(AUTO_HANDLE_INTERRUPTIONS) ?: true,
            interceptPlayerActionsTriggeredExternally = true,
            skipSilence = playerOptions?.getBoolean(SKIP_SILENCE) ?: false,
            wakeMode = playerOptions?.getInt(WAKE_MODE, 0) ?: 0
        )
        // Apply cellularPreload from JS options into the service-level flag
        // (not into kotlin-audio's PlayerOptions, see comment above).
        cellularPreload = playerOptions?.getBoolean(CELLULAR_PRELOAD_KEY, false) ?: false
        // Live resume behaviour: 'position' (default) or 'live-edge'.
        resumeLiveAtEdge =
            playerOptions?.getString(LIVE_RESUME_BEHAVIOR_KEY) == LIVE_RESUME_BEHAVIOR_LIVE_EDGE
        player = QueuedAudioPlayer(this@MusicService, options)
        // Media-session play (Android Auto, notification, Bluetooth) is
        // served by the forwarding player and never reaches `play()`
        // below, so the flag has to live on the player too.
        player.resumeLiveAtEdge = resumeLiveAtEdge
        fakePlayer.release()
        sessionPlayer = NowPlayingPlayer(player.forwardingPlayer)
        mediaSession.player = sessionPlayer
        sessionPlayer.listenAfterSession()
        observeEvents()
    }

    @MainThread
    fun updateOptions(options: Bundle) {
        latestOptions = options
        val androidOptions = options.getBundle(ANDROID_OPTIONS_KEY)

        if (androidOptions?.containsKey(AUDIO_OFFLOAD_KEY) == true) {
            player.setAudioOffload(androidOptions.getBoolean(AUDIO_OFFLOAD_KEY))
        }
        if (androidOptions?.containsKey(SKIP_SILENCE) == true) {
            player.skipSilence = androidOptions.getBoolean(SKIP_SILENCE)
        }

        if (options.containsKey(MERGE_STREAM_METADATA_KEY)) {
            mergeStreamMetadata = options.getBoolean(MERGE_STREAM_METADATA_KEY)
        }

        appKilledPlaybackBehavior =
            AppKilledPlaybackBehavior::string.find(
                androidOptions?.getString(
                    APP_KILLED_PLAYBACK_BEHAVIOR_KEY
                )
            ) ?: AppKilledPlaybackBehavior.CONTINUE_PLAYBACK

        BundleUtils.getIntOrNull(androidOptions, STOP_FOREGROUND_GRACE_PERIOD_KEY)
            ?.let { setForegroundServiceTimeoutMs(it * 1000L) }

        player.alwaysPauseOnInterruption =
            androidOptions?.getBoolean(PAUSE_ON_INTERRUPTION_KEY) ?: false
        player.shuffleMode = androidOptions?.getBoolean(SHUFFLE_KEY) ?: false

        // setup progress update events if configured
        progressUpdateJob?.cancel()
        val updateInterval =
            BundleUtils.getDoubleOrNull(options, PROGRESS_UPDATE_EVENT_INTERVAL_KEY)
        if (updateInterval != null && updateInterval > 0) {
            progressUpdateJob = scope.launch {
                progressUpdateEventFlow(updateInterval).collect {
                    emit(
                        MusicEvents.PLAYBACK_PROGRESS_UPDATED,
                        it
                    )
                }
            }
        }
        val capabilities = capabilitiesFrom(options, "capabilities")
        var notificationCapabilities = capabilitiesFrom(options, "notificationCapabilities")
        if (notificationCapabilities.isEmpty()) notificationCapabilities = capabilities

        val playerCommandsBuilder = Player.Commands.Builder().addAll(
            // HACK: without COMMAND_GET_CURRENT_MEDIA_ITEM, notification cannot be created
            Player.COMMAND_GET_CURRENT_MEDIA_ITEM,
            Player.COMMAND_GET_TRACKS,
            Player.COMMAND_GET_TIMELINE,
            Player.COMMAND_GET_METADATA,
            Player.COMMAND_GET_AUDIO_ATTRIBUTES,
            Player.COMMAND_GET_VOLUME,
            Player.COMMAND_GET_DEVICE_VOLUME,
            Player.COMMAND_GET_TEXT,
            Player.COMMAND_SEEK_TO_MEDIA_ITEM,
            Player.COMMAND_SET_MEDIA_ITEM,
            Player.COMMAND_PREPARE,
            Player.COMMAND_RELEASE,
        )
        notificationCapabilities.forEach {
            when (it) {
                Capability.PLAY, Capability.PAUSE -> {
                    playerCommandsBuilder.add(Player.COMMAND_PLAY_PAUSE)
                }

                Capability.STOP -> {
                    playerCommandsBuilder.add(Player.COMMAND_STOP)
                }

                Capability.SEEK_TO -> {
                    playerCommandsBuilder.add(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
                }

                else -> {}
            }
        }
        val forwardInterval = jumpIntervalSeconds(forward = true)
        val backwardInterval = jumpIntervalSeconds(forward = false)
        customLayout = CustomCommandButton.entries
            .filter { notificationCapabilities.contains(it.capability) }
            .map { c -> c.commandButton(forwardInterval, backwardInterval) }
        val sessionCommandsBuilder =
            MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS.buildUpon()
        customLayout.forEach { v ->
            v.sessionCommand?.let { sessionCommandsBuilder.add(it) }
        }

        val newSessionCommands = sessionCommandsBuilder.build()
        val newPlayerCommands = playerCommandsBuilder.build()
        sessionCommands = newSessionCommands
        playerCommands = newPlayerCommands

        // Push the new layout and commands to every connected controller
        // that onConnect hands them to: the media notification, Android
        // Auto and Android Automotive. Updating only the notification left
        // car head units showing the buttons from connection time.
        // https://github.com/androidx/media/blob/c35a9d62baec57118ea898e271ac66819399649b/demos/session_service/src/main/java/androidx/media3/demo/session/DemoMediaLibrarySessionCallback.kt#L107
        val controllers = LinkedHashSet<MediaSession.ControllerInfo>(mediaSession.connectedControllers)
        mediaSession.mediaNotificationControllerInfo?.let { controllers.add(it) }
        for (controller in controllers) {
            if (receivesCustomLayout(controller)) {
                mediaSession.setMediaButtonPreferences(controller, customLayout)
                mediaSession.setAvailableCommands(controller, newSessionCommands, newPlayerCommands)
            }
        }
    }

    /**
     * Controllers that get [customLayout], [sessionCommands] and
     * [playerCommands]. Keep in sync with the check in `onConnect`.
     */
    private fun receivesCustomLayout(controller: MediaSession.ControllerInfo): Boolean =
        mediaSession.isMediaNotificationController(controller) ||
            mediaSession.isAutomotiveController(controller) ||
            mediaSession.isAutoCompanionController(controller)

    /**
     * Reads a list of `Capability` ordinals. Values that are not a known
     * ordinal (a newer JS constant, a typo, a fractional number) are
     * skipped instead of throwing out of `updateOptions`.
     */
    private fun capabilitiesFrom(options: Bundle, key: String): List<Capability> {
        // The bridge stores the array as an ArrayList<Any?>; read the
        // elements as Any? so a non-Int entry cannot fail a cast.
        @Suppress("DEPRECATION")
        val raw = options.getSerializable(key) as? List<*> ?: return emptyList()
        return raw.mapNotNull { value ->
            val number = (value as? Number)?.toDouble() ?: return@mapNotNull null
            if (number != Math.floor(number)) return@mapNotNull null
            Capability.entries.getOrNull(number.toInt())
        }
    }

    @MainThread
    private fun progressUpdateEventFlow(interval: Double) = flow {
        while (true) {
            if (player.isPlaying) {
                val bundle = progressUpdateEvent()
                emit(bundle)
            }

            delay((interval * 1000).toLong())
        }
    }

    @MainThread
    private suspend fun progressUpdateEvent(): Bundle {
        return withContext(Dispatchers.Main) {
            Bundle().apply {
                putDouble(POSITION_KEY, reportedPositionMs().toSeconds())
                putDouble(DURATION_KEY, player.duration.toSeconds())
                putDouble(BUFFERED_POSITION_KEY, player.bufferedPosition.toSeconds())
                putInt(TRACK_KEY, player.currentIndex)
            }
        }
    }

    @MainThread
    fun add(track: Track) {
        add(listOf(track))
    }

    @MainThread
    fun add(tracks: List<Track>) {
        val items = tracks.map { it.toAudioItem() }
        player.add(items)
    }

    @MainThread
    fun add(tracks: List<Track>, atIndex: Int) {
        val items = tracks.map { it.toAudioItem() }
        player.add(items, atIndex)
    }

    @MainThread
    fun load(track: Track) {
        player.load(track.toAudioItem())
    }

    @MainThread
    fun move(fromIndex: Int, toIndex: Int) {
        player.move(fromIndex, toIndex);
    }

    @MainThread
    fun remove(index: Int) {
        remove(listOf(index))
    }

    @MainThread
    fun remove(indexes: List<Int>) {
        player.remove(indexes)
    }

    @MainThread
    fun clear() {
        resetLivePosition()
        player.clear()
    }

    @MainThread
    fun play() {
        // `liveResumeBehavior: 'live-edge'` — catch a live stream up to
        // what's on air before resuming, instead of replaying audio
        // buffered while paused.
        //
        // This covers play originating from JS (including a `RemotePlay`
        // handler that calls `TrackPlayer.play()`) and remote play with no
        // JS listener. Android Auto and the notification shade are served
        // by `InnerForwardingPlayer.play()`, which snaps itself because a
        // JS listener may never call through here. The seek is
        // idempotent, so a round-trip that snaps again is fine.
        if (resumeLiveAtEdge) {
            resetLivePosition()
            player.seekToLiveEdge()
        }
        player.play()
    }

    /**
     * Snap the active item to the live edge. No-op when the current
     * item isn't a live stream. Does not change whether playback is
     * running.
     */
    @MainThread
    fun seekToLiveEdge() {
        resetLivePosition()
        player.seekToLiveEdge()
    }

    @MainThread
    fun pause() {
        player.pause()
    }

    @MainThread
    fun stop() {
        resetLivePosition()
        player.stop()
    }

    @MainThread
    fun removeUpcomingTracks() {
        player.removeUpcomingItems()
    }

    @MainThread
    fun removePreviousTracks() {
        player.removePreviousItems()
    }

    @MainThread
    fun skip(index: Int) {
        resetLivePosition()
        player.jumpToItem(index)
    }

    @MainThread
    fun skipToNext() {
        resetLivePosition()
        player.next()
    }

    @MainThread
    fun skipToPrevious() {
        resetLivePosition()
        player.previous()
    }

    @MainThread
    fun seekTo(seconds: Float) {
        resetLivePosition()
        player.seek((seconds * 1000).toLong(), TimeUnit.MILLISECONDS)
    }

    @MainThread
    fun seekBy(offset: Float) {
        resetLivePosition()
        player.seekBy((offset.toLong()), TimeUnit.SECONDS)
    }

    @MainThread
    fun retry() {
        player.prepare()
    }

    // MARK: - Preloading API (B3)

    /**
     * Hint to the player that it should warm up the next [count] tracks in the
     * queue. Idempotent per-track-index within a single service lifecycle.
     *
     * Implementation (B3 follow-up, 2026-05-11):
     *  - Each upcoming track is registered with a [Media3PreloadController]
     *    that wraps Media3 1.8.0's [androidx.media3.exoplayer.source.preload.DefaultPreloadManager].
     *  - The preloader's `MediaSource.Factory` is the same `MediaFactory`
     *    used by the live player, seeded with the shared
     *    [AudioCacheManager] `SimpleCache` — so any bytes fetched land in
     *    the on-disk cache and are consumed by playback without a second
     *    round-trip (closes the C1 integration on the preload path).
     *  - [PreloadProgress] is emitted at ~10 Hz from the active-rank
     *    poll loop in the controller; `bytesLoaded` is read from the
     *    cache directly (byte-accurate). [PreloadCompleted] fires once
     *    the preloader hits its target status; [PreloadFailed] fires on
     *    any preload error.
     *
     *  The [DefaultLoadControl] tuning in `Buffer.kt` is still active for
     *  the live-playback path — the two systems are independent: the
     *  load control owns the steady-state buffer window around the
     *  current item, while the preloader warms the head of upcoming
     *  items so a `skip()` resolves to a buffer hit.
     *
     * Respects [cellularPreload] — if `false` and the active network is
     * metered (NET_CAPABILITY_NOT_METERED is absent), the call no-ops and
     * emits PreloadFailed reason='cellular-blocked' for each requested track.
     */
    @MainThread
    fun preloadNext(count: Int) {
        if (count <= 0) return
        val current = player.currentIndex.coerceAtLeast(0)
        val total = tracks.size
        val startIndex = if (current < 0) 0 else current + 1
        val endIndex = (startIndex + count).coerceAtMost(total)
        if (startIndex >= endIndex) return

        val isMetered = isActiveNetworkMetered()
        if (!cellularPreload && isMetered) {
            for (i in startIndex until endIndex) {
                val bundle = Bundle().apply {
                    putInt("trackIndex", i)
                    putString("reason", "cellular-blocked")
                }
                emit(MusicEvents.PRELOAD_FAILED, bundle)
            }
            return
        }

        val controller = ensurePreloadController()
        for (i in startIndex until endIndex) {
            // Idempotency: skip if we've already requested preload for this index.
            if (!preloadedIndices.add(i)) continue
            val mediaItem = mediaItemForTrack(i)
            if (mediaItem == null) {
                // No URI we can hand to Media3 (raw resource, malformed, …).
                // Roll back the dedupe entry and surface a failure so JS
                // can react instead of waiting indefinitely.
                preloadedIndices.remove(i)
                val bundle = Bundle().apply {
                    putInt("trackIndex", i)
                    putString("reason", "unknown")
                    putString("error", "no preloadable media URI")
                }
                emit(MusicEvents.PRELOAD_FAILED, bundle)
                continue
            }
            controller.preload(i, mediaItem)
        }

        // Make sure the player is prepared so the active-playback load
        // control also begins buffering. The preloader runs independently
        // but `prepare()` is required for the playback path to be ready
        // when the user finally skips.
        if (player.exoPlayer.playbackState == Player.STATE_IDLE) {
            player.prepare()
        }
    }

    /**
     * Cancel any in-flight preload work tracked via [preloadNext]. Already-
     * buffered data is retained in the shared on-disk cache (Media3's
     * `DefaultPreloadManager` does not evict on `remove`). Pending dedupe
     * entries are cleared so a subsequent [preloadNext] can re-issue them.
     */
    @MainThread
    fun cancelPreload() {
        preloadedIndices.clear()
        preloadController?.cancelAll()
    }

    /**
     * Build a [MediaItem] for a queued track suitable for handing to the
     * preload manager. Returns `null` for items that don't have a usable
     * URI (e.g. raw resources, which are local already and don't benefit
     * from preload). The `customCacheKey` is set from the track's
     * `cacheKey` when present so the preloaded bytes are keyed the same
     * way `MediaFactory` keys them on the playback path.
     *
     * Important: kotlin-audio's [MediaFactory] reads the URI / headers /
     * user-agent / type from `mediaItem.mediaMetadata.extras` (the legacy
     * shape used by `TrackAudioItem.toMediaItem()`), not from
     * `localConfiguration`. We populate those keys here so that the same
     * factory can serve both the live-playback path and this preloader.
     */
    private fun mediaItemForTrack(index: Int): MediaItem? {
        val track = tracks.getOrNull(index) ?: return null
        val uri = track.uri ?: return null
        // Skip raw-resource and local URIs — they're already on-disk and
        // routing them through the preload manager doesn't save anything.
        val scheme = uri.scheme?.lowercase()
        if (scheme == null || scheme == "android.resource" || scheme == "file" || scheme == "content") {
            return null
        }
        // Live streams are endless — preloading one holds an open
        // connection forever and never reaches a "preloaded" state.
        // Mirrors the same skip on the iOS preloader.
        if (track.isLiveStream) {
            return null
        }
        val extras = Bundle().apply {
            putString("uri", uri.toString())
            track.userAgent?.let { putString("user-agent", it) }
            track.headers?.let { putSerializable("headers", it) }
            // type: "default" | "dash" | "hls" | "smoothstreaming" — matches
            // MediaFactory.createMediaSource branching.
            putString("type", track.type.name.lowercase())
            // resource-id absent => MediaFactory treats it as 0 / non-raw.
        }
        val metadata = androidx.media3.common.MediaMetadata.Builder()
            .setExtras(extras)
            .build()
        val builder = MediaItem.Builder()
            .setUri(uri)
            .setMediaMetadata(metadata)
            // Stable id so the preload manager and the live player can
            // route to the same source (and our [findIndex] lookup works
            // across MediaItem instances that share the same id+uri).
            .setMediaId("preload-${track.queueId}-$index")
        // Only progressive sources may carry a custom cache key. For
        // adaptive formats (HLS / DASH / SmoothStreaming) a single key
        // would apply to every segment load and collide them into one
        // cache entry, corrupting playback ("resource unavailable").
        // Adaptive segments are cached per-URL instead. Keep this in
        // sync with the playback path in AudioItem.toMediaItem().
        if (track.type == MediaType.DEFAULT) {
            track.cacheKey?.let { builder.setCustomCacheKey(it) }
        }
        return builder.build()
    }

    private fun ensurePreloadController(): Media3PreloadController {
        preloadController?.let { return it }
        // Share the same MediaSource.Factory the live player uses — same
        // headers / user-agent / cache routing — by constructing a
        // [MediaFactory] seeded with the shared on-disk cache. We don't
        // reuse the player's instance directly because Media3 requires
        // an unattached factory to build a `DefaultPreloadManager`.
        val mediaSourceFactory = MediaFactory(this, AudioCacheManager.getSimpleCache())
        val callbacks = object : Media3PreloadController.Callbacks {
            override fun onProgress(trackIndex: Int, bytesLoaded: Long, bytesTotal: Long?) {
                val bundle = Bundle().apply {
                    putInt("trackIndex", trackIndex)
                    putDouble("bytesLoaded", bytesLoaded.toDouble())
                    if (bytesTotal != null && bytesTotal > 0L) {
                        putDouble("bytesTotal", bytesTotal.toDouble())
                    }
                }
                emit(MusicEvents.PRELOAD_PROGRESS, bundle)
            }

            override fun onCompleted(trackIndex: Int) {
                val bundle = Bundle().apply { putInt("trackIndex", trackIndex) }
                emit(MusicEvents.PRELOAD_COMPLETED, bundle)
            }

            override fun onFailed(trackIndex: Int, error: String?) {
                // Drop the dedupe entry so the host can retry the same index.
                preloadedIndices.remove(trackIndex)
                val bundle = Bundle().apply {
                    putInt("trackIndex", trackIndex)
                    putString("reason", "network")
                    if (error != null) putString("error", error)
                }
                emit(MusicEvents.PRELOAD_FAILED, bundle)
            }
        }
        val controller = Media3PreloadController(this, mediaSourceFactory, callbacks)
        preloadController = controller
        return controller
    }

    private fun isActiveNetworkMetered(): Boolean {
        val cm = getSystemService(android.content.Context.CONNECTIVITY_SERVICE)
            as? android.net.ConnectivityManager ?: return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val active = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(active) ?: return false
            return !caps.hasCapability(
                android.net.NetworkCapabilities.NET_CAPABILITY_NOT_METERED
            )
        }
        @Suppress("DEPRECATION")
        return cm.isActiveNetworkMetered
    }

    @MainThread
    fun getCurrentTrackIndex(): Int = player.currentIndex

    @MainThread
    fun getRate(): Float = player.playbackSpeed

    @MainThread
    fun setRate(value: Float) {
        player.playbackSpeed = value
    }

    @MainThread
    fun getRepeatMode(): RepeatMode = player.repeatMode

    @MainThread
    fun setRepeatMode(value: RepeatMode) {
        player.repeatMode = value
    }

    @MainThread
    fun getVolume(): Float = player.volume

    @MainThread
    fun setVolume(value: Float) {
        player.volume = value
    }

    @MainThread
    fun getDurationInSeconds(): Double = player.duration.toSeconds()

    @MainThread
    fun getPositionInSeconds(): Double = reportedPositionMs().toSeconds()

    /** The position to report: raw, or monotonic for a live item. */
    @MainThread
    private fun reportedPositionMs(): Long {
        val raw = player.position
        if (!player.isCurrentMediaItemLive) {
            liveHighWaterMs = -1L
            return raw
        }
        if (raw > liveHighWaterMs) liveHighWaterMs = raw
        return liveHighWaterMs
    }

    @MainThread
    private fun resetLivePosition() {
        liveHighWaterMs = -1L
    }

    @MainThread
    fun getBufferedPositionInSeconds(): Double = player.bufferedPosition.toSeconds()

    @MainThread
    fun getPlayerStateBundle(state: AudioPlayerState): Bundle {
        val bundle = Bundle()
        bundle.putString(STATE_KEY, state.asLibState.state)
        if (state == AudioPlayerState.ERROR) {
            bundle.putBundle(ERROR_KEY, getPlaybackErrorBundle())
        }
        return bundle
    }

    @MainThread
    fun updateMetadataForTrack(index: Int, bundle: Bundle) {
        tracks[index].let { currentTrack ->
            currentTrack.setMetadata(this, bundle, player.ratingType)

            player.replaceItem(index, currentTrack.toAudioItem())
        }
    }

    @MainThread
    fun updateNowPlayingMetadata(bundle: Bundle) {
        sessionPlayer.setNowPlayingMetadata(bundle)
    }

    /**
     * The player the media session sees. It lays the `updateNowPlayingMetadata`
     * fields over the current item's metadata for the notification, Android
     * Auto, and other controllers without changing the queued track. Fields the
     * override does not set still follow stream metadata. The override is
     * dropped when the current item changes.
     *
     * While a [MediaRequest] waits, a play from a controller sends it to JS
     * instead of playing, and the session's prepare and restart are dropped:
     * JS loads the request, so the current queue stays as it is.
     */
    private inner class NowPlayingPlayer(player: Player) : ForwardingPlayer(player) {
        private val sessionListeners = CopyOnWriteArraySet<Player.Listener>()
        private var nowPlayingOverride: MediaMetadata? = null

        /**
         * Call right after the media session takes this player. The session stores the metadata
         * passed to onMediaMetadataChanged, and this listener runs after the session's own in the
         * same event, so a stream metadata change still reaches the session with the override.
         */
        fun listenAfterSession() {
            wrappedPlayer.addListener(object : Player.Listener {
                override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                    if (nowPlayingOverride == null) return
                    nowPlayingOverride = null
                    notifyMediaMetadataChanged()
                }

                override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
                    if (nowPlayingOverride != null) notifyMediaMetadataChanged()
                }
            })
        }

        fun setNowPlayingMetadata(bundle: Bundle) {
            val builder = (nowPlayingOverride ?: MediaMetadata.EMPTY).buildUpon()
            if (bundle.containsKey("title")) builder.setTitle(bundle.getString("title"))
            if (bundle.containsKey("artist")) builder.setArtist(bundle.getString("artist"))
            if (bundle.containsKey("album")) builder.setAlbumTitle(bundle.getString("album"))
            if (bundle.containsKey("genre")) builder.setGenre(bundle.getString("genre"))
            if (bundle.containsKey("description")) builder.setDescription(bundle.getString("description"))
            if (bundle.containsKey("artwork")) {
                builder.setArtworkUri(BundleUtils.getUri(this@MusicService, bundle, "artwork"))
            }
            nowPlayingOverride = builder.build()
            notifyMediaMetadataChanged()
        }

        private fun notifyMediaMetadataChanged() {
            val metadata = mediaMetadata
            sessionListeners.forEach { it.onMediaMetadataChanged(metadata) }
        }

        override fun getMediaMetadata(): MediaMetadata {
            val override = nowPlayingOverride ?: return super.getMediaMetadata()
            return super.getMediaMetadata().buildUpon().populate(override).build()
        }

        override fun addListener(listener: Player.Listener) {
            super.addListener(listener)
            sessionListeners.add(listener)
        }

        override fun removeListener(listener: Player.Listener) {
            super.removeListener(listener)
            sessionListeners.remove(listener)
        }

        override fun play() {
            val request = waitingMediaRequest() ?: return super.play()
            mediaRequest = null
            remoteCommand(request.event, request.data)
        }

        override fun prepare() {
            if (waitingMediaRequest() == null) super.prepare()
        }

        override fun seekToDefaultPosition() {
            if (waitingMediaRequest() == null) super.seekToDefaultPosition()
        }
    }

    /**
     * A play-from-id or play-from-search request. Controllers ask to prepare
     * an item the same way they ask to play it: only a play that follows
     * within [MEDIA_REQUEST_WAIT_MS] makes it a play request.
     */
    private class MediaRequest(val event: String, val data: Bundle, val madeAt: Long)

    private var mediaRequest: MediaRequest? = null

    private fun waitingMediaRequest(): MediaRequest? = mediaRequest?.takeIf {
        SystemClock.elapsedRealtime() - it.madeAt < MEDIA_REQUEST_WAIT_MS
    }

    /**
     * The track the last active-track-changed event reported as active,
     * and its index at that time; the next event's `lastTrack` /
     * `lastIndex`. Tracked here because the player's previous index is
     * the timeline neighbour of the current item, not the item that was
     * active before (wrong after a jump, in shuffle, or after a removal).
     * Both become null once an event reports no active track, which is
     * what reset() / clear() produce.
     */
    private var lastActiveTrack: Track? = null
    private var lastActiveIndex: Int? = null

    private fun emitPlaybackTrackChangedEvents(
        reason: AudioItemTransitionReason?,
        oldPosition: Double
    ) {
        val bundle = Bundle()
        bundle.putDouble("lastPosition", oldPosition)
        reason?.let { bundle.putString("reason", activeTrackChangedReason(it)) }

        val queue = tracks
        val previous = lastActiveTrack
        if (previous != null) {
            // Where the previous track is now if it is still queued (an
            // earlier item may have been removed or moved), otherwise the
            // index it had when it was active.
            val queuedAt = queue.indexOfFirst { it === previous }
            val lastIndex = if (queuedAt >= 0) queuedAt else lastActiveIndex
            lastIndex?.let { bundle.putInt("lastIndex", it) }
            bundle.putBundle("lastTrack", previous.originalItem)
        }

        val index = player.currentIndex
        val current = queue.getOrNull(index)
        if (current != null) {
            bundle.putInt("index", index)
            bundle.putBundle("track", current.originalItem)
        }
        lastActiveTrack = current
        lastActiveIndex = if (current != null) index else null

        emit(MusicEvents.PLAYBACK_ACTIVE_TRACK_CHANGED, bundle)
    }

    /** The `reason` of PlaybackActiveTrackChanged for a transition. */
    private fun activeTrackChangedReason(reason: AudioItemTransitionReason): String =
        when (reason) {
            is AudioItemTransitionReason.AUTO -> "auto"
            is AudioItemTransitionReason.SEEK_TO_ANOTHER_AUDIO_ITEM -> "seek"
            is AudioItemTransitionReason.REPEAT -> "repeat"
            is AudioItemTransitionReason.QUEUE_CHANGED -> "playlistChanged"
        }

    /**
     * The jump interval in seconds from the latest `updateOptions`, read at
     * the moment of use. Falls back to [DEFAULT_JUMP_INTERVAL] when the
     * option is missing, not a number or not positive. Fractions are kept.
     */
    private fun jumpIntervalSeconds(forward: Boolean): Double {
        val key = if (forward) FORWARD_JUMP_INTERVAL_KEY else BACKWARD_JUMP_INTERVAL_KEY
        val interval = latestOptions?.getDouble(key, DEFAULT_JUMP_INTERVAL)
            ?: DEFAULT_JUMP_INTERVAL
        return if (interval.isNaN() || interval <= 0.0) DEFAULT_JUMP_INTERVAL else interval
    }

    /**
     * `remote-jump-forward` / `remote-jump-backward` with the `interval`
     * the JS event type promises. The single path for notification
     * buttons, media keys and session seekForward/seekBack.
     */
    @MainThread
    private fun remoteJump(forward: Boolean) {
        val interval = jumpIntervalSeconds(forward)
        val bundle = Bundle().apply {
            putDouble("interval", interval)
        }
        remoteCommand(
            if (forward) MusicEvents.BUTTON_JUMP_FORWARD else MusicEvents.BUTTON_JUMP_BACKWARD,
            bundle
        ) {
            val offsetMs = (interval * 1000).toLong().let { if (forward) it else -it }
            val cast = connectedCast()
            if (cast != null) {
                cast.seekBy(offsetMs)
            } else {
                resetLivePosition()
                player.seekBy(offsetMs, TimeUnit.MILLISECONDS)
            }
        }
    }

    private fun connectedCast(): RemoteCastTarget? = remoteCastTarget?.takeIf { it.isConnected() }

    /** After a local skip, hands the new active track to the receiver. */
    @MainThread
    private fun followSkipOnCast() {
        val cast = connectedCast() ?: return
        pause()
        cast.loadActiveTrack()
    }

    @MainThread
    private fun remotePlay() = remoteCommand(MusicEvents.BUTTON_PLAY) {
        connectedCast()?.play() ?: play()
    }

    @MainThread
    private fun remotePause() = remoteCommand(MusicEvents.BUTTON_PAUSE) {
        connectedCast()?.pause() ?: pause()
    }

    /**
     * Without a `remote-play-pause` listener the toggle is delivered as
     * `remote-play` or `remote-pause`, so an app that only listens for
     * those still decides what a headset button does.
     */
    @MainThread
    private fun remotePlayPause() = remoteCommand(MusicEvents.BUTTON_PLAY_PAUSE) {
        val cast = connectedCast()
        val shouldPlay = cast?.let { !it.isPlaying() } ?: Util.shouldShowPlayButton(player.exoPlayer)
        if (shouldPlay) {
            deliver(MusicEvents.BUTTON_PLAY, null) { cast?.play() ?: play() }
        } else {
            deliver(MusicEvents.BUTTON_PAUSE, null) { cast?.pause() ?: pause() }
        }
    }

    @MainThread
    private fun remoteStop() = remoteCommand(MusicEvents.BUTTON_STOP) { stop() }

    @MainThread
    private fun remoteNext() = remoteCommand(MusicEvents.BUTTON_SKIP_NEXT) {
        skipToNext()
        followSkipOnCast()
    }

    @MainThread
    private fun remotePrevious() = remoteCommand(MusicEvents.BUTTON_SKIP_PREVIOUS) {
        skipToPrevious()
        followSkipOnCast()
    }

    @MainThread
    private fun remoteSeek(positionMs: Long) {
        val bundle = Bundle().apply { putDouble("position", positionMs.toSeconds()) }
        remoteCommand(MusicEvents.BUTTON_SEEK_TO, bundle) {
            connectedCast()?.seekTo(positionMs) ?: seekTo(positionMs.toSeconds().toFloat())
        }
    }

    @MainThread
    private fun remoteSkip(index: Int, positionMs: Long) {
        val bundle = Bundle().apply { putInt("index", index) }
        remoteCommand(MusicEvents.BUTTON_SKIP, bundle) {
            if (index < 0 || index >= player.items.size) return@remoteCommand
            skip(index)
            if (positionMs != C.TIME_UNSET && positionMs > 0) {
                player.seek(positionMs, TimeUnit.MILLISECONDS)
            }
            followSkipOnCast()
        }
    }

    @MainThread
    private fun remoteRating(rating: Rating) {
        val bundle = Bundle().apply { setRating(this, "rating", rating) }
        remoteCommand(MusicEvents.BUTTON_SET_RATING, bundle)
    }

    /** The `remote-play-search` payload for a voice search. */
    private fun playFromSearchPayload(request: MediaItem.RequestMetadata) = Bundle().apply {
        putString("query", request.searchQuery ?: "")
        val extras = request.extras ?: return@apply
        SEARCH_FOCUS[extras.getString(MediaStore.EXTRA_MEDIA_FOCUS)]?.let { putString("focus", it) }
        extras.getString(MediaStore.EXTRA_MEDIA_TITLE)?.let { putString("title", it) }
        extras.getString(MediaStore.EXTRA_MEDIA_ARTIST)?.let { putString("artist", it) }
        extras.getString(MediaStore.EXTRA_MEDIA_ALBUM)?.let { putString("album", it) }
        extras.getString(MediaStore.EXTRA_MEDIA_PLAYLIST)?.let { putString("playlist", it) }
    }

    /** A command from outside the app, waiting for JS to start. */
    private class HeldCommand(
        val event: String,
        val data: Bundle?,
        val native: (() -> Unit)?,
        val heldAt: Long,
    )

    private val heldCommands = ArrayDeque<HeldCommand>()
    private val heldCommandsHandler = Handler(Looper.getMainLooper())
    private val releaseHeldCommandsRunnable = Runnable { releaseHeldCommands() }

    private val onJsListenersReported = Runnable {
        if (heldCommands.isEmpty()) return@Runnable
        // The playback service registers its listeners one by one, and
        // each one reports the whole set again.
        heldCommandsHandler.removeCallbacks(releaseHeldCommandsRunnable)
        heldCommandsHandler.postDelayed(releaseHeldCommandsRunnable, LISTENERS_SETTLE_MS)
    }

    /**
     * Routes a command from a media key, the notification, a car or
     * another controller. JS gets [event] when it has a listener for it;
     * otherwise [native] carries the command out. A null [native] makes
     * the command an event only.
     *
     * Before JS has reported its listeners, a command that arrives with
     * an empty queue is held and the playback service task is started:
     * that is where an app restores its queue, and its listener for the
     * command may not be registered yet.
     */
    @MainThread
    private fun remoteCommand(event: String, data: Bundle? = null, native: (() -> Unit)? = null) {
        val queueEmpty = !::player.isInitialized || player.exoPlayer.mediaItemCount == 0
        if (heldCommands.isEmpty() && (JsRemoteListeners.reported || !queueEmpty)) {
            deliver(event, data, native)
            return
        }
        Timber.d("Holding %s until JS reports its remote listeners", event)
        if (heldCommands.size >= MAX_HELD_COMMANDS) heldCommands.removeFirst()
        heldCommands.addLast(HeldCommand(event, data, native, SystemClock.elapsedRealtime()))
        if (heldCommands.size > 1) return
        heldCommandsHandler.postDelayed(releaseHeldCommandsRunnable, HOLD_FALLBACK_MS)
        try {
            startPlaybackServiceTask()
        } catch (t: Throwable) {
            Timber.w(t, "Could not start the playback service task")
        }
    }

    @MainThread
    private fun deliver(event: String, data: Bundle?, native: (() -> Unit)?) {
        if (native == null || event in JsRemoteListeners.events) {
            emit(event, data)
        } else if (::player.isInitialized) {
            native()
        }
    }

    /**
     * Delivers the held commands once JS has reported its listeners, or
     * once JS or the player is up but has no listener after
     * [HOLD_FALLBACK_MS]. While neither is up a command waits for at most
     * [HELD_COMMAND_TTL_MS] and is then dropped: a play press that old
     * should not start audio.
     */
    @MainThread
    private fun releaseHeldCommands() {
        heldCommandsHandler.removeCallbacks(releaseHeldCommandsRunnable)
        val now = SystemClock.elapsedRealtime()
        heldCommands.removeAll { now - it.heldAt >= HELD_COMMAND_TTL_MS }
        if (heldCommands.isEmpty()) return
        if (!JsRemoteListeners.reported && reactContext == null && !::player.isInitialized) {
            val oldest = heldCommands.first().heldAt
            heldCommandsHandler.postDelayed(
                releaseHeldCommandsRunnable,
                HELD_COMMAND_TTL_MS - (now - oldest)
            )
            return
        }
        val commands = heldCommands.toList()
        heldCommands.clear()
        Timber.d("Delivering %d held commands, JS listeners %s", commands.size, JsRemoteListeners.events)
        commands.forEach { deliver(it.event, it.data, it.native) }
    }

    private fun emitQueueEndedEvent() {
        val bundle = Bundle()
        bundle.putInt(TRACK_KEY, player.currentIndex)
        bundle.putDouble(POSITION_KEY, player.position.toSeconds())
        emit(MusicEvents.PLAYBACK_QUEUE_ENDED, bundle)
    }

    /**
     * Apply a stream-derived merge bundle to the active queue item.
     * Routes through the same [updateMetadataForTrack] write path the
     * public JS `updateMetadataForTrack` API uses, which refreshes the
     * Media3 MediaSession (notification / lock-screen / Auto pick the
     * change up automatically). After the merge, emits a JS
     * [MusicEvents.MEDIA_METADATA_CHANGED] event carrying the merged
     * track bundle.
     *
     * Early-returns when the flag is off, no track is loaded, the
     * current index is out of bounds, or the merge bundle is empty.
     */
    @MainThread
    private fun mergeStreamMetadataIntoActiveTrack(merge: Bundle) {
        if (!mergeStreamMetadata) return
        if (merge.isEmpty) return
        val index = player.currentIndex
        if (tracks.isEmpty() || index < 0 || index >= tracks.size) return

        updateMetadataForTrack(index, merge)

        val mergedBundle = Bundle().apply {
            putInt("index", index)
            putBundle("track", tracks[index].originalItem)
        }
        emit(MusicEvents.MEDIA_METADATA_CHANGED, mergedBundle)
    }

    /**
     * Convert a [PlaybackMetadata] (ICY/ID3/Vorbis/QuickTime parser
     * result) into a Track-shaped merge Bundle. Only fields the stream
     * actually populated are written, so a partial ICY `StreamTitle`
     * update (title only) doesn't wipe an existing artist.
     */
    private fun PlaybackMetadata.toMergeBundle(): Bundle = Bundle().apply {
        // Cp1252.repair is a no-op on text that is already decoded, so
        // ID3 / Vorbis titles pass through unchanged.
        Cp1252.repair(title)?.takeIf { it.isNotEmpty() }?.let { putString("title", it) }
        Cp1252.repair(artist)?.takeIf { it.isNotEmpty() }?.let { putString("artist", it) }
        album?.takeIf { it.isNotEmpty() }?.let { putString("album", it) }
        genre?.takeIf { it.isNotEmpty() }?.let { putString("genre", it) }
        date?.takeIf { it.isNotEmpty() }?.let { putString("date", it) }
    }

    /**
     * Map a common-metadata Bundle (Media3 [MediaMetadata] → adapter
     * output, see [MetadataAdapter.fromMediaMetadata]) onto a
     * Track-shaped merge Bundle. Keeps the field mapping aligned with
     * iOS so a queue item updated from common metadata looks the same
     * on both platforms.
     */
    private fun toMergeBundleFromCommon(common: Bundle): Bundle = Bundle().apply {
        Cp1252.repair(common.getString("title"))?.takeIf { it.isNotEmpty() }?.let { putString("title", it) }
        Cp1252.repair(common.getString("artist"))?.takeIf { it.isNotEmpty() }?.let { putString("artist", it) }
        common.getString("albumName")?.takeIf { it.isNotEmpty() }?.let { putString("album", it) }
        common.getString("genre")?.takeIf { it.isNotEmpty() }?.let { putString("genre", it) }
        common.getString("description")?.takeIf { it.isNotEmpty() }?.let { putString("description", it) }
        common.getString("artworkUri")?.takeIf { it.isNotEmpty() }?.let { putString("artwork", it) }
        val date = common.getString("creationDate")?.takeIf { it.isNotEmpty() }
            ?: common.getString("creationYear")?.takeIf { it.isNotEmpty() }
        date?.let { putString("date", it) }
    }

    @MainThread
    private fun observeEvents() {
        scope.launch {
            event.stateChange.collect {
                emit(MusicEvents.PLAYBACK_STATE, getPlayerStateBundle(it))

                if (it == AudioPlayerState.ENDED && player.nextItem == null) {
                    emitQueueEndedEvent()
                }
            }
        }

        scope.launch {
            // Seeks that do not pass through this service (a session
            // seekToLiveEdge, the restart after stop) still reset the
            // live high-water mark.
            event.positionChanged.collect {
                if (it is PositionChangedReason.SEEK || it is PositionChangedReason.SEEK_FAILED) {
                    resetLivePosition()
                }
            }
        }

        scope.launch {
            event.audioItemTransition.collect {
                resetLivePosition()
                // Repeat-one loops are reported too (reason "repeat",
                // index == lastIndex), so JS can count plays.
                emitPlaybackTrackChangedEvents(
                    it,
                    (it?.oldPosition ?: 0).toSeconds()
                )
            }
        }

        scope.launch {
            event.onAudioFocusChanged.collect {
                Bundle().apply {
                    putBoolean(IS_FOCUS_LOSS_PERMANENT_KEY, it.isFocusLostPermanently)
                    putBoolean(IS_PAUSED_KEY, it.isPaused)
                    emit(MusicEvents.BUTTON_DUCK, this)
                }
            }
        }

        scope.launch {
            event.onPlayerActionTriggeredExternally.collect {
                when (it) {
                    is MediaSessionCallback.RATING -> remoteRating(it.rating)
                    is MediaSessionCallback.SEEK -> remoteSeek(it.positionMs)
                    is MediaSessionCallback.SKIP -> remoteSkip(it.index, it.positionMs)
                    MediaSessionCallback.PLAY -> remotePlay()
                    MediaSessionCallback.PAUSE -> remotePause()
                    MediaSessionCallback.NEXT -> remoteNext()
                    MediaSessionCallback.PREVIOUS -> remotePrevious()
                    MediaSessionCallback.STOP -> remoteStop()
                    MediaSessionCallback.FORWARD -> remoteJump(forward = true)
                    MediaSessionCallback.REWIND -> remoteJump(forward = false)
                }
            }
        }

        scope.launch {
            event.onTimedMetadata.collect {
                val data = MetadataAdapter.fromMetadata(it)
                val bundle = Bundle().apply {
                    putParcelableArrayList(METADATA_PAYLOAD_KEY, ArrayList(data))
                }
                emit(MusicEvents.METADATA_TIMED_RECEIVED, bundle)

                // TODO: Handle the different types of metadata and publish to new events
                val metadata = PlaybackMetadata.fromId3Metadata(it)
                    ?: PlaybackMetadata.fromIcy(it)
                    ?: PlaybackMetadata.fromVorbisComment(it)
                    ?: PlaybackMetadata.fromQuickTime(it)

                if (metadata != null) {
                    Bundle().apply {
                        putString("source", metadata.source)
                        putString("title", metadata.title)
                        putString("url", metadata.url)
                        putString("artist", metadata.artist)
                        putString("album", metadata.album)
                        putString("date", metadata.date)
                        putString("genre", metadata.genre)
                        emit(MusicEvents.PLAYBACK_METADATA, this)
                    }
                    // Stream-driven merge: ICY radio + ID3 (podcast)
                    // streams flow through this path; merge them into
                    // the active queue item just like the common-metadata
                    // path does so the lock-screen / Auto / useActiveTrack
                    // see the live title.
                    mergeStreamMetadataIntoActiveTrack(metadata.toMergeBundle())
                }
            }
        }

        scope.launch {
            event.onCommonMetadata.collect {
                // This arrives a dispatch after the player raised it. When
                // the queue was replaced in between, as by an unawaited
                // reset() then setQueue(), it describes the previous item,
                // and merging it would write that item's title into the
                // new track at the same index.
                if (it != player.exoPlayer.mediaMetadata) return@collect
                val data = MetadataAdapter.fromMediaMetadata(it)
                val bundle = Bundle().apply {
                    putBundle(METADATA_PAYLOAD_KEY, data)
                }
                emit(MusicEvents.METADATA_COMMON_RECEIVED, bundle)
                // Stream-driven merge (default on). Maps the
                // common-metadata bundle's iOS-shaped keys onto Track
                // keys and applies them to the active item via the
                // existing `updateMetadataForTrack` write path —
                // Media3's MediaSession picks the change up
                // automatically, which gives us lock-screen +
                // Android Auto for free.
                mergeStreamMetadataIntoActiveTrack(toMergeBundleFromCommon(data))
            }
        }

        scope.launch {
            event.playWhenReadyChange.collect {
                Bundle().apply {
                    putBoolean("playWhenReady", it.playWhenReady)
                    emit(MusicEvents.PLAYBACK_PLAY_WHEN_READY_CHANGED, this)
                }
            }
        }

        scope.launch {
            event.playbackError.collect {
                emit(MusicEvents.PLAYBACK_ERROR, getPlaybackErrorBundle())
            }
        }
    }

    private fun getPlaybackErrorBundle(): Bundle {
        val bundle = Bundle()
        val error = playbackError
        if (error?.message != null) {
            bundle.putString("message", error.message)
        }
        if (error?.code != null) {
            bundle.putString("code", "android-" + error.code)
        }
        return bundle
    }

    @SuppressLint("VisibleForTests")
    @MainThread
    fun emit(event: String, data: Bundle? = null) {
        reactContext?.emitDeviceEvent(event, data?.let { Arguments.fromBundle(it) })
    }

    @SuppressLint("VisibleForTests")
    @MainThread
    private fun emitList(event: String, data: List<Bundle> = emptyList()) {
        val payload = Arguments.createArray()
        data.forEach { payload.pushMap(Arguments.fromBundle(it)) }

        reactContext?.emitDeviceEvent(event, payload)
    }

    override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig {
        return HeadlessJsTaskConfig(TASK_KEY, Arguments.createMap(), 0, true)
    }

    @MainThread
    fun startPlaybackServiceTask() {
        startTask(getTaskConfig(null))
    }

    @MainThread
    override fun onBind(intent: Intent?): IBinder? {
        val intentAction = intent?.action
        Timber.d("intentAction = $intentAction")
        return if (intentAction != null) {
            super.onBind(intent)
        } else {
            binder
        }
    }

    override fun onUnbind(intent: Intent?): Boolean {
        val intentAction = intent?.action
        Timber.d("intentAction = $intentAction")
        return super.onUnbind(intent)
    }

    // A service that was only bound never gets onTaskRemoved, so its notification outlives the
    // process (https://github.com/androidx/media/issues/843). Start in the foreground once to make
    // it a started service, then let media3 decide.
    override fun onUpdateNotification(session: MediaSession, startInForegroundRequired: Boolean) {
        super.onUpdateNotification(session, startInForegroundRequired || needsFirstForegroundStart)
        if (isPlaybackOngoing()) needsFirstForegroundStart = false
    }

    // Android refused a foreground start. A service that never reached the foreground was never
    // started, so a notification would outlive its process (androidx/media#843). Post nothing for
    // it, as media3 does. Otherwise post the notification without the foreground state.
    private fun onForegroundServiceStartRefused() {
        if (needsFirstForegroundStart) return
        scope.launch { onUpdateNotification(mediaSession, false) }
    }

    @MainThread
    override fun onTaskRemoved(rootIntent: Intent?) {
        onUnbind(rootIntent)
        Timber.d("isInitialized = ${::player.isInitialized}, appKilledPlaybackBehavior = $appKilledPlaybackBehavior")
        if (!::player.isInitialized) {
            mediaSession.release()
            return
        }

        when (appKilledPlaybackBehavior) {
            AppKilledPlaybackBehavior.PAUSE_PLAYBACK -> {
                Timber.d("Pausing playback - appKilledPlaybackBehavior = $appKilledPlaybackBehavior")
                player.pause()
            }
            AppKilledPlaybackBehavior.STOP_PLAYBACK_AND_REMOVE_NOTIFICATION -> {
                Timber.d("Killing service - appKilledPlaybackBehavior = $appKilledPlaybackBehavior")
                mediaSession.release()
                player.clear()
                player.stop()
                // HACK: the service first stops, then starts, then call onTaskRemove. Why system
                // registers the service being restarted?
                player.destroy()
                scope.cancel()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(true)
                }
                onDestroy()
                // https://github.com/androidx/media/issues/27#issuecomment-1456042326
                stopSelf()
                exitProcess(0)
            }

            else -> {}
        }
    }

    @SuppressLint("VisibleForTests")
    private fun selfWake(clientPackageName: String): Boolean {
        val reactActivity = reactContext?.currentActivity
        if (
        // HACK: validate reactActivity is present; if not, send wake intent
            (reactActivity == null || reactActivity.isDestroyed)
            && Settings.canDrawOverlays(this)
        ) {
            val currentTime = System.currentTimeMillis()
            if (currentTime - lastWake < 100000) {
                return false
            }
            lastWake = currentTime
            val activityIntent = packageManager.getLaunchIntentForPackage(packageName)
            activityIntent!!.data = Uri.parse("trackplayer://service-bound")
            activityIntent.action = Intent.ACTION_VIEW
            activityIntent.flags = Intent.FLAG_ACTIVITY_NEW_TASK
            var activityOptions = ActivityOptions.makeBasic()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                activityOptions = activityOptions.setPendingIntentBackgroundActivityStartMode(
                    ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                )
            }
            this.startActivity(activityIntent, activityOptions.toBundle())
            return true
        }
        return false
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaLibrarySession {
        Timber.d("${controllerInfo.packageName}")
        return mediaSession
    }

    @MainThread
    override fun onHeadlessJsTaskFinish(taskId: Int) {
        // This is empty so ReactNative doesn't kill this service
    }

    @MainThread
    override fun onDestroy() {
        // Also when setupPlayer never ran, as when a car binds the service and
        // leaves before JS sets up the player: a session that is not released
        // keeps its ID, and the next onCreate in this process throws.
        mediaSession.release()
        // A browser service created before the next onCreate would otherwise
        // attach this dead token, and it can attach only one.
        compatSessionToken = null
        if (::player.isInitialized) {
            Timber.d("Destroying player")
            player.destroy()
        } else {
            fakePlayer.release()
        }

        // B3 follow-up: release the Media3 preload manager. Safe when
        // [preloadController] was never created (cellularPreload-blocked
        // or simply unused).
        preloadController?.release()
        preloadController = null
        preloadedIndices.clear()

        JsRemoteListeners.removeReportObserver(onJsListenersReported)
        heldCommandsHandler.removeCallbacks(releaseHeldCommandsRunnable)
        heldCommands.clear()

        progressUpdateJob?.cancel()
        super.onDestroy()
    }

    fun onMediaKeyEvent(intent: Intent?): Boolean? {
        val keyEvent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
        } else {
            intent?.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT)
        }

        if (keyEvent?.action == KeyEvent.ACTION_DOWN) {
            return when (keyEvent.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    remotePlayPause()
                    true
                }

                KeyEvent.KEYCODE_MEDIA_STOP -> {
                    remoteStop()
                    true
                }

                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    remotePause()
                    true
                }

                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                    remotePlay()
                    true
                }

                KeyEvent.KEYCODE_MEDIA_NEXT -> {
                    remoteNext()
                    true
                }

                KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                    remotePrevious()
                    true
                }

                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD, KeyEvent.KEYCODE_MEDIA_STEP_FORWARD -> {
                    remoteJump(forward = true)
                    true
                }

                KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD, KeyEvent.KEYCODE_MEDIA_STEP_BACKWARD -> {
                    remoteJump(forward = false)
                    true
                }

                else -> null
            }
        }
        return null
    }

    @MainThread
    inner class MusicBinder : Binder() {
        val service = this@MusicService
    }

    private inner class InnerMediaSessionCallback : MediaLibrarySession.Callback {
        // HACK: I'm sure most of the callbacks were not implemented correctly.
        // ATM I only care that andorid auto still functions.

        override fun onDisconnected(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ) {
            emit(MusicEvents.CONNECTOR_DISCONNECTED, Bundle().apply {
                putString("package", controller.packageName)
            })
            super.onDisconnected(session, controller)
        }

        // Configure commands available to the controller in onConnect()
        @OptIn(UnstableApi::class)
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo
        ): MediaSession.ConnectionResult {
            Timber.d("${controller.packageName}")
            val isMediaNotificationController = session.isMediaNotificationController(controller)
            val isAutomotiveController = session.isAutomotiveController(controller)
            val isAutoCompanionController = session.isAutoCompanionController(controller)
            emit(MusicEvents.CONNECTOR_CONNECTED, Bundle().apply {
                putString("package", controller.packageName)
                putBoolean("isMediaNotificationController", isMediaNotificationController)
                putBoolean("isAutomotiveController", isAutomotiveController)
                putBoolean("isAutoCompanionController", isAutoCompanionController)
            })
            if (controller.packageName in arrayOf(
                    "com.android.systemui",
                    // https://github.com/googlesamples/android-media-controller
                    "com.example.android.mediacontroller",
                    // Android Auto
                    "com.google.android.projection.gearhead"
                )
            ) {
                // HACK: attempt to wake up activity (for legacy APM). if not, start headless.
                if (!selfWake(controller.packageName)) {
                    onStartCommand(null, 0, 0)
                }
            }
            return if (
                isMediaNotificationController ||
                isAutomotiveController ||
                isAutoCompanionController
            ) {
                MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                    .setMediaButtonPreferences(customLayout)
                    .setAvailableSessionCommands(
                        sessionCommands
                            ?: MediaSession.ConnectionResult.DEFAULT_SESSION_AND_LIBRARY_COMMANDS
                    )
                    .setAvailablePlayerCommands(
                        playerCommands ?: MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS
                    )
                    .build()
            } else {
                super.onConnect(session, controller)
            }
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            command: SessionCommand,
            args: Bundle
        ): ListenableFuture<SessionResult> {
            player.forwardingPlayer.let {
                when (command.customAction) {
                    CustomCommandButton.JUMP_BACKWARD.customAction -> { it.seekBack() }
                    CustomCommandButton.JUMP_FORWARD.customAction -> { it.seekForward() }
                    CustomCommandButton.NEXT.customAction -> { it.seekToNext() }
                    CustomCommandButton.PREVIOUS.customAction -> { it.seekToPrevious() }
                }
            }
            return super.onCustomCommand(session, controller, command, args)
        }


        override fun onMediaButtonEvent(
            session: MediaSession,
            controllerInfo: MediaSession.ControllerInfo,
            intent: Intent
        ): Boolean {
            return onMediaKeyEvent(intent) ?: super.onMediaButtonEvent(
                session,
                controllerInfo,
                intent
            )
        }

        /**
         * Play with an empty queue, for example from a Bluetooth device or
         * the resume card after the process was killed. The app restores
         * its queue in JS, so this only reports the request. When it
         * fails, media3 calls play() on the session player, which routes
         * `remote-play` once the player is set up; before that, play is
         * routed here so it is held until JS starts.
         */
        override fun onPlaybackResumption(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            isForPlayback: Boolean
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            // Without `isForPlayback` the system only asks what to show on
            // its resume card. Reporting that would let an app's resume
            // handler start audio nobody asked for. A play that a media
            // request waits for carries out the request instead.
            if (!isForPlayback || waitingMediaRequest() != null) {
                return Futures.immediateFailedFuture(UnsupportedOperationException())
            }
            remoteCommand(MusicEvents.PLAYBACK_RESUME, Bundle().apply {
                putString("package", controller.packageName)
            })
            if (!::player.isInitialized) remotePlay()
            return Futures.immediateFailedFuture(UnsupportedOperationException())
        }

        /**
         * Prepare or play from a media id, a search or a URI. Android Auto
         * sends a tap on a playable browse item, and Assistant a voice
         * search, this way. JS loads the tracks, so the session gets no
         * items, which leaves the queue as it is, and the request waits for
         * the session's play: see [MediaRequest]. Without a JS listener the
         * future fails and nothing happens.
         */
        override fun onSetMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
            startIndex: Int,
            startPositionMs: Long
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> {
            val item = mediaItems.singleOrNull()
                ?: return super.onSetMediaItems(
                    mediaSession, controller, mediaItems, startIndex, startPositionMs
                )
            val request = item.requestMetadata
            val (event, data) = when {
                request.searchQuery != null ->
                    MusicEvents.BUTTON_PLAY_FROM_SEARCH to playFromSearchPayload(request)

                item.mediaId.isNotEmpty() ->
                    MusicEvents.BUTTON_PLAY_FROM_ID to Bundle().apply {
                        putString("id", item.mediaId)
                        BrowseStore.extrasFor(this@MusicService, item.mediaId, request.extras)
                            ?.let { putBundle("extras", it) }
                    }

                else -> return super.onSetMediaItems(
                    mediaSession, controller, mediaItems, startIndex, startPositionMs
                )
            }
            if (JsRemoteListeners.reported && event !in JsRemoteListeners.events) {
                mediaRequest = null
                return Futures.immediateFailedFuture(UnsupportedOperationException())
            }
            mediaRequest = MediaRequest(event, data, SystemClock.elapsedRealtime())
            return Futures.immediateFuture(
                MediaSession.MediaItemsWithStartPosition(emptyList(), C.INDEX_UNSET, C.TIME_UNSET)
            )
        }

        override fun onSetRating(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            rating: Rating
        ): ListenableFuture<SessionResult> {
            remoteRating(rating)
            return super.onSetRating(session, controller, rating)
        }
    }

    private fun getPendingIntentFlags(): Int {
        return PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_CANCEL_CURRENT
    }

    companion object {
        /**
         * D1a: legacy MediaSessionCompat.Token derived from the Media3
         * MediaLibrarySession's platform token, exposed for
         * RNTapedeckBrowserService.setSessionToken(...). Null until the
         * service has finished `onCreate`.
         */
        @Volatile
        @JvmStatic
        var compatSessionToken: android.support.v4.media.session.MediaSessionCompat.Token? = null
            internal set

        // Process-wide: see claimDebugLogTree().
        @Volatile
        private var debugLogTreePlanted = false

        const val EMPTY_NOTIFICATION_ID = 1
        const val STATE_KEY = "state"
        const val ERROR_KEY = "error"
        const val EVENT_KEY = "event"
        const val DATA_KEY = "data"
        const val TRACK_KEY = "track"
        const val NEXT_TRACK_KEY = "nextTrack"
        const val POSITION_KEY = "position"
        const val DURATION_KEY = "duration"
        const val BUFFERED_POSITION_KEY = "buffered"

        const val TASK_KEY = "TrackPlayer"

        const val MIN_BUFFER_KEY = "minBuffer"
        const val MAX_BUFFER_KEY = "maxBuffer"
        const val PLAY_BUFFER_KEY = "playBuffer"
        const val BACK_BUFFER_KEY = "backBuffer"

        const val FORWARD_JUMP_INTERVAL_KEY = "forwardJumpInterval"
        const val BACKWARD_JUMP_INTERVAL_KEY = "backwardJumpInterval"
        const val PROGRESS_UPDATE_EVENT_INTERVAL_KEY = "progressUpdateEventInterval"
        const val MERGE_STREAM_METADATA_KEY = "mergeStreamMetadata"

        const val MAX_CACHE_SIZE_KEY = "maxCacheSize"

        const val ANDROID_OPTIONS_KEY = "android"

        const val CUSTOM_ACTIONS_KEY = "customActions"

        const val APP_KILLED_PLAYBACK_BEHAVIOR_KEY = "appKilledPlaybackBehavior"
        const val AUDIO_OFFLOAD_KEY = "audioOffload"
        const val SHUFFLE_KEY = "shuffle"
        const val STOP_FOREGROUND_GRACE_PERIOD_KEY = "stopForegroundGracePeriod"
        const val PAUSE_ON_INTERRUPTION_KEY = "alwaysPauseOnInterruption"
        const val AUTO_UPDATE_METADATA = "autoUpdateMetadata"
        const val AUTO_HANDLE_INTERRUPTIONS = "autoHandleInterruptions"
        const val ANDROID_AUDIO_CONTENT_TYPE = "androidAudioContentType"
        const val IS_FOCUS_LOSS_PERMANENT_KEY = "permanent"
        const val IS_PAUSED_KEY = "paused"

        const val HANDLE_NOISY = "androidHandleAudioBecomingNoisy"
        const val ALWAYS_SHOW_NEXT = "androidAlwaysShowNext"
        const val SKIP_SILENCE = "androidSkipSilence"
        const val WAKE_MODE = "androidWakeMode"
        const val CELLULAR_PRELOAD_KEY = "cellularPreload"
        const val LIVE_RESUME_BEHAVIOR_KEY = "liveResumeBehavior"
        const val LIVE_RESUME_BEHAVIOR_LIVE_EDGE = "live-edge"

        const val DEFAULT_JUMP_INTERVAL = 15.0

        /** Most commands held while JS starts; the oldest is dropped first. */
        private const val MAX_HELD_COMMANDS = 8

        /** How long held commands wait for JS to report its listeners
         *  when JS or the player is up. */
        private const val HOLD_FALLBACK_MS = 5_000L

        /** Oldest a held command may get before it is dropped. */
        private const val HELD_COMMAND_TTL_MS = 15_000L

        /** Quiet time after a listener report before held commands go out. */
        private const val LISTENERS_SETTLE_MS = 250L

        /** How long a prepared media request waits for a play. */
        private const val MEDIA_REQUEST_WAIT_MS = 5_000L

        /** Voice search focus (`MediaStore.EXTRA_MEDIA_FOCUS`) to the
         *  `remote-play-search` `focus` values. */
        private val SEARCH_FOCUS = mapOf(
            "vnd.android.cursor.item/artist" to "artist",
            "vnd.android.cursor.item/album" to "album",
            "vnd.android.cursor.item/playlist" to "playlist",
            "vnd.android.cursor.item/genre" to "genre",
        )
    }
}
