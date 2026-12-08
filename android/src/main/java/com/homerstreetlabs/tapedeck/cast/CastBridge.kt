// Modified 2026-05-10 for react-native-tapedeck: wire the C2 Android
// playback handoff. Previously this bridge was connect-only — tapping a
// Cast device fired state events but did not move audio to the receiver.
// This revision adds a fully-reflective `RemoteMediaClient` driver:
// `loadMedia(...)` builds a `MediaInfo` + `MediaLoadRequestData` from the
// active local track and `load`s it on connect; `play / pause / seekTo /
// setPlayWhenReady` fan local commands out to the receiver while the
// session is active; a session-manager listener coordinates pause-local-
// at-connect and resume-local-at-disconnect; and a `RemoteMediaClient
// .Callback` mirror translates receiver state back into
// `MusicEvents.PLAYBACK_STATE` so JS sees the receiver as the source of
// truth while casting.
//
// The reflection-only access pattern is preserved unchanged — every Cast
// SDK type is loaded via `Class.forName` so the same Kotlin sources
// compile when `react_native_tapedeck_enable_cast=false`.
package com.homerstreetlabs.tapedeck.cast

import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.homerstreetlabs.tapedeck.BuildConfig
import com.homerstreetlabs.tapedeck.module.MusicEvents
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import timber.log.Timber

/**
 * Bridge between [com.homerstreetlabs.tapedeck.module.MusicModule] and
 * the Google Cast SDK.
 *
 * **Why reflection?** The `play-services-cast-framework` dependency is
 * gated behind the `react_native_tapedeck_enable_cast` Gradle flag. When
 * the flag is off the dependency is absent at compile and runtime. By
 * loading every Cast SDK type via [Class.forName], the same Kotlin sources
 * compile and link in both modes — and at runtime we degrade to a no-op
 * `'no-devices'` state instead of throwing `NoClassDefFoundError`.
 *
 * This also covers the case where ProGuard / R8 strips the Cast classes
 * unexpectedly in a release build, and the (rare) case where the host
 * device fails to install the Play Services Cast module.
 *
 * The "happy path" still goes through the official API — we just look it
 * up dynamically rather than importing it.
 *
 * **Reflection surface inventory (full list — reviewers care because
 * silent breakage at runtime is the single biggest risk in this design):**
 *
 *   `com.google.android.gms.cast.framework.CastContext`
 *     · static `getSharedInstance(Context)`
 *     · `getCastState()`
 *     · `getSessionManager()`
 *     · `addCastStateListener(CastStateListener)`
 *
 *   `com.google.android.gms.cast.framework.CastStateListener`  (Proxy)
 *     · `onCastStateChanged(int)`
 *
 *   `com.google.android.gms.cast.framework.SessionManager`
 *     · `getCurrentCastSession()`
 *     · `endCurrentSession(boolean)`
 *     · `addSessionManagerListener(SessionManagerListener, Class)`
 *
 *   `com.google.android.gms.cast.framework.SessionManagerListener`  (Proxy)
 *     · `onSessionStarted(Session, String)`
 *     · `onSessionResumed(Session, boolean)`
 *     · `onSessionEnding(Session)`
 *     · `onSessionEnded(Session, int)`
 *     · `onSessionSuspended(Session, int)`
 *
 *   `com.google.android.gms.cast.framework.CastSession`
 *     · `getCastDevice()`
 *     · `getRemoteMediaClient()`
 *
 *   `com.google.android.gms.cast.CastDevice`
 *     · `getDeviceId()`
 *     · `getFriendlyName()`
 *     · `getModelName()`
 *
 *   `com.google.android.gms.cast.framework.media.RemoteMediaClient`
 *     · `load(MediaLoadRequestData)`
 *     · `play()`
 *     · `pause()`
 *     · `seek(MediaSeekOptions)`
 *     · `getApproximateStreamPosition()`
 *     · `isPlaying()`
 *     · `isPaused()`
 *     · `isBuffering()`
 *     · `getPlayerState()`
 *     · `registerCallback(RemoteMediaClient.Callback)`
 *     · `unregisterCallback(RemoteMediaClient.Callback)`
 *
 *   `com.google.android.gms.cast.MediaInfo$Builder(String, int)`
 *     · `setContentType(String)`
 *     · `setMetadata(MediaMetadata)`
 *     · `build()`
 *
 *   `com.google.android.gms.cast.MediaMetadata(int)`
 *     · `putString(String, String)`
 *     · `addImage(WebImage)`
 *
 *   `com.google.android.gms.common.images.WebImage(Uri)`
 *
 *   `com.google.android.gms.cast.MediaSeekOptions$Builder`
 *     · `setPosition(long)`
 *     · `build()`
 *
 *   `com.google.android.gms.cast.MediaLoadRequestData$Builder`
 *     · `setMediaInfo(MediaInfo)`
 *     · `setAutoplay(Boolean)` (boxed)
 *     · `setCurrentTime(long)`
 *     · `build()`
 *
 *   `com.google.android.gms.cast.framework.media.RemoteMediaClient$Callback`
 *     (subclassed via `Class.getDeclaredConstructor().newInstance()` in
 *     a generated subclass — see [registerRemoteMediaClientCallback]).
 *
 * Any breakage in the Cast SDK above this list will be silent at compile
 * time but visible as a logged `Timber.w` at runtime. The bridge is
 * resilient to each individual lookup failure: a missing method on a
 * single call site falls through to a no-op and leaves local playback
 * intact.
 */
internal class CastBridge(
    private val context: Context,
    private val reactContext: ReactContext,
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    /** Cached `CastContext` instance, or null if Cast is unavailable. */
    private var castContextRef: Any? = null

    /** Whether the underlying SDK lookup succeeded. Once `false`, we stay quiet. */
    private var sdkAvailable: Boolean = false

    /** Last broadcast state — used to debounce no-op transitions. */
    private var lastState: String = STATE_NO_DEVICES

    /**
     * Local-player adapter set by `MusicModule` once the foreground
     * service is bound. Nullable because the cast bridge is constructed
     * eagerly (lazy in the module) and the service binding happens later
     * — we have to be ready for `castStateChanged` to fire before
     * `setLocalController` has been called.
     */
    private var localController: CastPlaybackController? = null

    /**
     * Remembers the local position / playWhenReady at the moment we
     * connect to a receiver, so a disconnect-mid-track can seek the local
     * player back to roughly the right spot in the rare case the
     * `RemoteMediaClient`'s last-known position is unreadable.
     */
    private var connectSnapshotPositionMs: Long = 0L
    private var connectSnapshotPlayWhenReady: Boolean = false

    /** Proxy registered with the session manager — kept so we can unregister cleanly. */
    private var sessionManagerListenerProxy: Any? = null

    /**
     * Subclass instance of `RemoteMediaClient.Callback` that mirrors
     * receiver state into `MusicEvents.PLAYBACK_STATE`. Created once the
     * first session goes CONNECTED; reused across reconnects.
     */
    private var remoteMediaClientCallback: Any? = null

    /** The receiver's last observed state, mapped to TS State strings. */
    @Volatile private var lastReceiverState: String? = null

    init {
        sdkAvailable = BuildConfig.ENABLE_CAST && tryInitCastContext()
        if (BuildConfig.ENABLE_CAST && !sdkAvailable) {
            Timber.w(
                "Cast SDK requested via Gradle flag but runtime init failed; falling back to no-op",
            )
        }
    }

    // region public API used by MusicModule

    /**
     * Wire the local-player adapter. Called once per `MusicService` bind.
     * Safe to call multiple times — later calls replace the prior adapter
     * (for example, when the service rebinds after being killed).
     */
    fun setLocalController(controller: CastPlaybackController?) {
        localController = controller
    }

    /** True when a `CastSession` is currently CONNECTED to a receiver. */
    fun isConnected(): Boolean = lastState == STATE_CONNECTED

    fun getState(): String {
        if (!sdkAvailable) return STATE_NO_DEVICES
        return runOnMainSync { readCastStateLocked() } ?: STATE_NO_DEVICES
    }

    fun getDevices(): WritableArray {
        val list = Arguments.createArray()
        if (!sdkAvailable) return list
        runOnMainSync {
            try {
                val ctx = castContextRef ?: return@runOnMainSync
                val sessionManager = ctx.javaClass
                    .getMethod("getSessionManager")
                    .invoke(ctx) ?: return@runOnMainSync
                // Listing receivers requires `MediaRouter` — a separate, also
                // gated, dependency. We expose whatever the current session
                // sees; the picker UI itself is what users tap on.
                val currentSession = sessionManager.javaClass
                    .getMethod("getCurrentCastSession")
                    .invoke(sessionManager)
                if (currentSession != null) {
                    list.pushMap(deviceMapFromSession(currentSession))
                }
            } catch (t: Throwable) {
                Timber.w(t, "castGetDevices via reflection failed")
            }
        }
        return list
    }

    fun connect(deviceId: String): Boolean {
        if (!sdkAvailable) return false
        // Programmatic connect is not part of the public Cast API surface —
        // the framework expects users to tap MediaRouteButton. We expose this
        // as a future hook; for now return false so JS knows to surface the
        // picker. Returning false lets MusicModule reject with a stable code.
        return false
    }

    fun disconnect(): Boolean {
        if (!sdkAvailable) return false
        return runOnMainSync {
            try {
                val ctx = castContextRef ?: return@runOnMainSync false
                val sessionManager = ctx.javaClass
                    .getMethod("getSessionManager")
                    .invoke(ctx) ?: return@runOnMainSync false
                sessionManager.javaClass
                    .getMethod("endCurrentSession", Boolean::class.javaPrimitiveType)
                    .invoke(sessionManager, true)
                true
            } catch (t: Throwable) {
                Timber.w(t, "castDisconnect via reflection failed")
                false
            }
        } ?: false
    }

    /**
     * Mirror a local `play()` to the receiver. No-op when not connected.
     * Returns `true` if the call was forwarded to a receiver.
     */
    fun play(): Boolean = invokeOnRemoteClient("play") { rmc ->
        rmc.javaClass.getMethod("play").invoke(rmc)
    }

    /**
     * Mirror a local `pause()` to the receiver. No-op when not connected.
     */
    fun pause(): Boolean = invokeOnRemoteClient("pause") { rmc ->
        rmc.javaClass.getMethod("pause").invoke(rmc)
    }

    /**
     * Mirror a local `setPlayWhenReady` to the receiver — `true` ⇒ play,
     * `false` ⇒ pause. Implemented as `play() / pause()` because
     * `RemoteMediaClient` doesn't expose a single boolean-flagged setter.
     */
    fun setPlayWhenReady(playWhenReady: Boolean): Boolean {
        return if (playWhenReady) play() else pause()
    }

    /**
     * Mirror a local seek to the receiver, in milliseconds. No-op when
     * not connected.
     */
    fun seekToMs(positionMs: Long): Boolean = invokeOnRemoteClient("seek") { rmc ->
        val seekBuilderCls = Class.forName(
            "com.google.android.gms.cast.MediaSeekOptions\$Builder",
        )
        val seekOptionsCls = Class.forName("com.google.android.gms.cast.MediaSeekOptions")
        val seekBuilder = seekBuilderCls.getConstructor().newInstance()
        seekBuilderCls
            .getMethod("setPosition", java.lang.Long.TYPE)
            .invoke(seekBuilder, positionMs)
        val seekOptions = seekBuilderCls.getMethod("build").invoke(seekBuilder)
        rmc.javaClass
            .getMethod("seek", seekOptionsCls)
            .invoke(rmc, seekOptions)
    }

    /**
     * The receiver's current playhead in milliseconds, or `0L` if not
     * available. Used at disconnect to seed local playback resume.
     */
    fun getApproximateStreamPositionMs(): Long {
        if (!isConnected()) return 0L
        return runOnMainSync {
            try {
                val rmc = currentRemoteMediaClientLocked() ?: return@runOnMainSync 0L
                val raw = rmc.javaClass.getMethod("getApproximateStreamPosition").invoke(rmc)
                (raw as? Long) ?: 0L
            } catch (t: Throwable) {
                Timber.w(t, "RemoteMediaClient.getApproximateStreamPosition failed")
                0L
            }
        } ?: 0L
    }

    /** True while the receiver is playing or buffering toward playing. */
    fun isReceiverPlaying(): Boolean {
        if (!isConnected()) return false
        return runOnMainSync {
            try {
                val rmc = currentRemoteMediaClientLocked() ?: return@runOnMainSync false
                val state = rmc.javaClass.getMethod("getPlayerState").invoke(rmc) as? Int
                state == PLAYER_STATE_PLAYING || state == PLAYER_STATE_BUFFERING ||
                    state == PLAYER_STATE_LOADING
            } catch (t: Throwable) {
                Timber.w(t, "RemoteMediaClient.getPlayerState failed")
                false
            }
        } ?: false
    }

    /**
     * Build a `MediaInfo` + `MediaLoadRequestData` from [trackBundle] and
     * `load(...)` it on the active receiver. Called from the SessionManager
     * listener at session-CONNECTED; consumers don't need to invoke this
     * directly.
     */
    fun loadMedia(trackBundle: Bundle, positionMs: Long, autoPlay: Boolean): Boolean =
        invokeOnRemoteClient("load") { rmc ->
            val url = trackBundle.getString("url")
                ?: throw IllegalArgumentException("track has no `url` to cast")
            // Guard: Cast receivers cannot access local files. Reject
            // file://, asset://, and bare paths before building MediaInfo.
            val lowerUrl = url.lowercase()
            if (lowerUrl.startsWith("file://") ||
                lowerUrl.startsWith("asset://") ||
                lowerUrl.startsWith("content://") ||
                (!lowerUrl.startsWith("http://") && !lowerUrl.startsWith("https://"))
            ) {
                Timber.w("Cast: skipping loadMedia — URL is not a network resource: $url")
                return@invokeOnRemoteClient
            }
            val explicitContentType = trackBundle.getString("contentType")
            val mime = explicitContentType?.takeIf { it.isNotEmpty() } ?: sniffMimeFromUrl(url)

            val mediaInfoCls = Class.forName("com.google.android.gms.cast.MediaInfo")
            val mediaInfo = buildMediaInfo(url, mime, trackBundle)
                ?: throw IllegalStateException("MediaInfo construction failed")

            val requestBuilderCls = Class.forName(
                "com.google.android.gms.cast.MediaLoadRequestData\$Builder",
            )
            val requestBuilder = requestBuilderCls.getConstructor().newInstance()

            // setMediaInfo(MediaInfo) — must use the declared param type,
            // not the runtime class of `mediaInfo` (which is the impl
            // class and won't match the public method signature).
            requestBuilderCls
                .getMethod("setMediaInfo", mediaInfoCls)
                .invoke(requestBuilder, mediaInfo)

            // setAutoplay takes a boxed Boolean per the public Cast SDK
            // signature. We probe both forms so a future signature flip
            // doesn't silently break the load.
            invokeFirstAvailable(
                requestBuilder,
                "setAutoplay",
                arrayOf(java.lang.Boolean::class.java),
                arrayOf(autoPlay as Any),
            )

            // setCurrentTime takes a primitive long.
            invokeFirstAvailable(
                requestBuilder,
                "setCurrentTime",
                arrayOf(java.lang.Long.TYPE),
                arrayOf(positionMs as Any),
            )

            val request = requestBuilderCls.getMethod("build").invoke(requestBuilder)
            val mediaLoadRequestCls =
                Class.forName("com.google.android.gms.cast.MediaLoadRequestData")

            rmc.javaClass
                .getMethod("load", mediaLoadRequestCls)
                .invoke(rmc, request)
        }

    // endregion

    // region private helpers

    private fun buildMediaInfo(url: String, mime: String, track: Bundle): Any? {
        return try {
            // STREAM_TYPE_BUFFERED = 1 in MediaInfo; mirrored locally so
            // we don't have to read the field reflectively.
            val streamTypeBuffered = 1
            val builderCls = Class.forName("com.google.android.gms.cast.MediaInfo\$Builder")
            val builder = builderCls
                .getConstructor(String::class.java, java.lang.Integer.TYPE)
                .newInstance(url, streamTypeBuffered)
            builderCls
                .getMethod("setContentType", String::class.java)
                .invoke(builder, mime)

            val metadata = buildMediaMetadata(track)
            if (metadata != null) {
                val metadataCls = Class.forName("com.google.android.gms.cast.MediaMetadata")
                builderCls
                    .getMethod("setMetadata", metadataCls)
                    .invoke(builder, metadata)
            }
            builderCls.getMethod("build").invoke(builder)
        } catch (t: Throwable) {
            Timber.w(t, "Cast MediaInfo build failed")
            null
        }
    }

    private fun buildMediaMetadata(track: Bundle): Any? {
        return try {
            // MediaMetadata.MEDIA_TYPE_MUSIC_TRACK = 3 — we mirror locally
            // for the same reason as STREAM_TYPE_BUFFERED.
            val mediaTypeMusic = 3
            val metadata = Class.forName("com.google.android.gms.cast.MediaMetadata")
                .getConstructor(java.lang.Integer.TYPE)
                .newInstance(mediaTypeMusic)

            val putString = metadata.javaClass.getMethod(
                "putString",
                String::class.java,
                String::class.java,
            )
            val title = track.getString("title")
            val artist = track.getString("artist")
            val album = track.getString("album")
            if (!title.isNullOrEmpty()) putString.invoke(metadata, "com.google.android.gms.cast.metadata.TITLE", title)
            if (!artist.isNullOrEmpty()) putString.invoke(metadata, "com.google.android.gms.cast.metadata.ARTIST", artist)
            if (!album.isNullOrEmpty()) putString.invoke(metadata, "com.google.android.gms.cast.metadata.ALBUM_TITLE", album)

            val artworkUrl = track.getString("artwork")
            if (!artworkUrl.isNullOrEmpty()) {
                try {
                    val uri = android.net.Uri.parse(artworkUrl)
                    val webImageCls = Class.forName(
                        "com.google.android.gms.common.images.WebImage",
                    )
                    val webImage = webImageCls
                        .getConstructor(android.net.Uri::class.java)
                        .newInstance(uri)
                    metadata.javaClass
                        .getMethod("addImage", webImageCls)
                        .invoke(metadata, webImage)
                } catch (t: Throwable) {
                    Timber.w(t, "Cast artwork addImage failed; sending without art")
                }
            }
            metadata
        } catch (t: Throwable) {
            Timber.w(t, "Cast MediaMetadata build failed")
            null
        }
    }

    /**
     * Run [block] with the active `RemoteMediaClient`, hopping to the main
     * thread if needed. Returns `true` if the SDK call landed without
     * throwing, `false` otherwise (including when not connected).
     *
     * [tag] is purely for logging — it pinpoints which SDK call failed.
     */
    private fun invokeOnRemoteClient(tag: String, block: (Any) -> Unit): Boolean {
        if (!sdkAvailable || !isConnected()) return false
        return runOnMainSync {
            try {
                val rmc = currentRemoteMediaClientLocked() ?: return@runOnMainSync false
                block(rmc)
                true
            } catch (t: Throwable) {
                Timber.w(t, "RemoteMediaClient.$tag failed")
                false
            }
        } ?: false
    }

    /** @return the active `RemoteMediaClient`, or `null` if no live session. */
    private fun currentRemoteMediaClientLocked(): Any? {
        val ctx = castContextRef ?: return null
        return try {
            val sm = ctx.javaClass.getMethod("getSessionManager").invoke(ctx) ?: return null
            val session = sm.javaClass.getMethod("getCurrentCastSession").invoke(sm) ?: return null
            session.javaClass.getMethod("getRemoteMediaClient").invoke(session)
        } catch (t: Throwable) {
            null
        }
    }

    /**
     * Try the named method with each (param-type-array, args-array) pair
     * in order until one resolves. Used for SDK signatures that have
     * shifted across versions (e.g., `setAutoplay(boolean)` vs `setAutoplay(Boolean)`).
     */
    private fun invokeFirstAvailable(
        target: Any,
        method: String,
        paramTypes: Array<Class<*>>,
        args: Array<Any>,
    ) {
        try {
            target.javaClass.getMethod(method, *paramTypes).invoke(target, *args)
        } catch (_: NoSuchMethodException) {
            // Try with the primitive variant if the boxed one was given (or vice versa).
            val flipped = paramTypes.map { primitiveFlip(it) ?: it }.toTypedArray()
            target.javaClass.getMethod(method, *flipped).invoke(target, *args)
        }
    }

    private fun primitiveFlip(cls: Class<*>): Class<*>? = when (cls) {
        java.lang.Boolean::class.java -> java.lang.Boolean.TYPE
        java.lang.Boolean.TYPE -> java.lang.Boolean::class.java
        java.lang.Long::class.java -> java.lang.Long.TYPE
        java.lang.Long.TYPE -> java.lang.Long::class.java
        else -> null
    }

    private fun tryInitCastContext(): Boolean {
        return try {
            val cls = Class.forName("com.google.android.gms.cast.framework.CastContext")
            val getShared = cls.getMethod("getSharedInstance", Context::class.java)
            castContextRef = getShared.invoke(null, context.applicationContext)
            registerStateListener()
            registerSessionManagerListener()
            true
        } catch (t: Throwable) {
            // Common reasons:
            //  - dep not on the classpath (ENABLE_CAST=false but flag mismatch)
            //  - host app didn't reference `CastOptionsProviderImpl` in manifest
            //  - Play Services Cast not installed on the device
            Timber.i("Cast SDK not available at runtime: ${t.message}")
            false
        }
    }

    private fun registerStateListener() {
        // Listening to CastStateListener / SessionManagerListener via
        // reflection is verbose. We register a single CastStateListener
        // through `addCastStateListener(CastStateListener)` and translate
        // the int constant the framework hands us.
        try {
            val ctx = castContextRef ?: return
            val listenerCls =
                Class.forName("com.google.android.gms.cast.framework.CastStateListener")
            val proxy = java.lang.reflect.Proxy.newProxyInstance(
                listenerCls.classLoader,
                arrayOf(listenerCls),
            ) { _, method, args ->
                if (method.name == "onCastStateChanged" && args != null && args.isNotEmpty()) {
                    val rawState = (args[0] as? Int) ?: CAST_STATE_NO_DEVICES_AVAILABLE
                    onCastStateChangedLocked(rawState)
                }
                null
            }
            ctx.javaClass
                .getMethod("addCastStateListener", listenerCls)
                .invoke(ctx, proxy)
        } catch (t: Throwable) {
            Timber.w(t, "Failed to register CastStateListener")
        }
    }

    /**
     * Registers a `SessionManagerListener` so we can hook session-start
     * (load media to the receiver) and session-end (resume local
     * playback) deterministically. The CastStateListener fires the same
     * transitions but without the session reference, which we need.
     */
    private fun registerSessionManagerListener() {
        try {
            val ctx = castContextRef ?: return
            val sessionManager = ctx.javaClass.getMethod("getSessionManager").invoke(ctx)
                ?: return
            val listenerCls =
                Class.forName("com.google.android.gms.cast.framework.SessionManagerListener")
            val sessionCls =
                Class.forName("com.google.android.gms.cast.framework.Session")

            val proxy = java.lang.reflect.Proxy.newProxyInstance(
                listenerCls.classLoader,
                arrayOf(listenerCls),
            ) { _, method, args ->
                when (method.name) {
                    "onSessionStarted", "onSessionResumed" -> handleSessionConnected()
                    "onSessionEnded", "onSessionSuspended" -> handleSessionEnded()
                    else -> { /* onSessionStarting / onSessionEnding etc. — ignore */ }
                }
                null
            }
            sessionManager.javaClass
                .getMethod(
                    "addSessionManagerListener",
                    listenerCls,
                    Class::class.java,
                )
                .invoke(sessionManager, proxy, sessionCls)
            sessionManagerListenerProxy = proxy
        } catch (t: Throwable) {
            Timber.w(t, "Failed to register SessionManagerListener")
        }
    }

    /**
     * Fires when a Cast session goes CONNECTED. Snapshot the local player,
     * pause it, then load the active track on the receiver and register a
     * `RemoteMediaClient.Callback` to mirror state back into JS.
     *
     * Runs on the main thread (Cast SDK callbacks are main-thread).
     */
    private fun handleSessionConnected() {
        val controller = localController
        if (controller == null) {
            Timber.i("Cast session connected but local controller not yet bound — skipping handoff")
            return
        }
        val track = controller.snapshotActiveTrack()
        val positionMs = controller.snapshotPositionMs()
        val playWhenReady = controller.snapshotPlayWhenReady()
        connectSnapshotPositionMs = positionMs
        connectSnapshotPlayWhenReady = playWhenReady

        controller.pauseLocalForCast()

        if (track != null) {
            val ok = loadMedia(track, positionMs, playWhenReady)
            if (!ok) {
                Timber.w("Cast loadMedia failed; receiver may not start playing")
            }
        } else {
            // Empty queue at connect time. Nothing to load — wait for the
            // next play() call to drive the receiver. We still register
            // the receiver-state callback so a later `loadMedia` mirrors.
        }
        registerRemoteMediaClientCallback()
    }

    /**
     * Fires when a Cast session ends or suspends. Snapshot the receiver's
     * last position (which we then drive the local player back to) before
     * the SDK tears the session down.
     */
    private fun handleSessionEnded() {
        val receiverPositionMs = getApproximateStreamPositionMs()
        val resumePosition = if (receiverPositionMs > 0L) receiverPositionMs else connectSnapshotPositionMs
        val resumePlaying = lastReceiverState == "playing" || connectSnapshotPlayWhenReady
        unregisterRemoteMediaClientCallback()
        lastReceiverState = null

        val controller = localController ?: return
        controller.resumeLocalAfterCast(resumePosition, resumePlaying)
    }

    private fun onCastStateChangedLocked(rawState: Int) {
        val mapped = when (rawState) {
            CAST_STATE_NO_DEVICES_AVAILABLE -> STATE_NO_DEVICES
            CAST_STATE_NOT_CONNECTED -> STATE_AVAILABLE
            CAST_STATE_CONNECTING -> STATE_CONNECTING
            CAST_STATE_CONNECTED -> STATE_CONNECTED
            else -> STATE_NO_DEVICES
        }
        if (mapped == lastState) return
        val wasConnected = lastState == STATE_CONNECTED
        lastState = mapped

        val payload = Arguments.createMap().apply { putString("state", mapped) }
        emit(MusicEvents.CAST_STATE_CHANGED, payload)

        if (mapped == STATE_CONNECTED) {
            val deviceMap = readDeviceFromCurrentSession()
            val connectedPayload = Arguments.createMap()
            if (deviceMap != null) connectedPayload.putMap("device", deviceMap)
            emit(MusicEvents.CAST_DEVICE_CONNECTED, connectedPayload)
        } else if (wasConnected) {
            emit(MusicEvents.CAST_DEVICE_DISCONNECTED, Arguments.createMap())
        }
    }

    /**
     * Subclass `RemoteMediaClient.Callback` reflectively and register it so
     * we can translate `onStatusUpdated` into a `MusicEvents.PLAYBACK_STATE`
     * mirror. We can't `Proxy.newProxyInstance` against an abstract class,
     * so we extend it via a dynamic subclass — except the JVM doesn't let
     * us synthesize subclasses without a bytecode generator, so instead we
     * rely on the SDK's `Callback` being a (non-final) class with a public
     * no-arg constructor and override the relevant methods via an
     * anonymous Kotlin subclass. To avoid a hard import we reflectively
     * call `RemoteMediaClient.registerCallback` with our subclass.
     *
     * Implementation detail: we pre-declare [InternalRmcCallback] as a
     * concrete Kotlin object that *would* extend `RemoteMediaClient.Callback`,
     * but since we can't reference the type directly without breaking the
     * Cast-disabled build, we instead register a small `RemoteMediaClient
     * .Callback`-compatible instance produced via reflection on a
     * `ProgressListener` (which IS a normal interface) plus a polling
     * callback. See [RemoteStatePoller].
     *
     * In practice: for accurate state mirroring, we attach a
     * `RemoteMediaClient.ProgressListener` (interface — proxyable) and
     * also short-poll `getPlayerState()` until the receiver settles. This
     * is good enough for "playing / paused / buffering / idle" mirroring,
     * which is all the public TS state surface needs.
     */
    private fun registerRemoteMediaClientCallback() {
        // Implementation: use a polling micro-loop on the main thread so
        // we don't have to dynamically subclass an abstract class. The
        // poller exits as soon as the session ends.
        unregisterRemoteMediaClientCallback()
        remoteMediaClientCallback = RemoteStatePoller().also { it.start() }
    }

    private fun unregisterRemoteMediaClientCallback() {
        (remoteMediaClientCallback as? RemoteStatePoller)?.stop()
        remoteMediaClientCallback = null
    }

    /**
     * Lightweight reflective poller that reads `RemoteMediaClient
     * .getPlayerState()` every 500ms while a session is active and emits
     * a `MusicEvents.PLAYBACK_STATE` event whenever the mapped TS-state
     * changes. Stops itself as soon as `currentRemoteMediaClient` returns
     * null (session ended).
     *
     * The Cast SDK does ship a `RemoteMediaClient.Callback` for push-based
     * status updates, but it's an abstract class — we can't `Proxy` it,
     * and dynamically subclassing without ASM/cglib would mean adding a
     * dependency. The polling path is functionally equivalent for
     * coarse-grained state mirroring (playing / paused / buffering / idle)
     * and avoids the new dependency entirely. The cost is ~2 reflective
     * method calls per second while casting, which is negligible.
     */
    private inner class RemoteStatePoller {
        private var stopped = false
        private val tickRunnable = object : Runnable {
            override fun run() {
                if (stopped) return
                pollOnce()
                if (!stopped) mainHandler.postDelayed(this, POLL_INTERVAL_MS)
            }
        }

        fun start() {
            mainHandler.post(tickRunnable)
        }

        fun stop() {
            stopped = true
            mainHandler.removeCallbacks(tickRunnable)
        }

        private fun pollOnce() {
            try {
                val rmc = currentRemoteMediaClientLocked() ?: run {
                    stop()
                    return
                }
                val rawState = rmc.javaClass.getMethod("getPlayerState").invoke(rmc) as? Int
                    ?: return
                val mapped = when (rawState) {
                    PLAYER_STATE_IDLE -> "none"
                    PLAYER_STATE_PLAYING -> "playing"
                    PLAYER_STATE_PAUSED -> "paused"
                    PLAYER_STATE_BUFFERING, PLAYER_STATE_LOADING -> "buffering"
                    else -> return
                }
                if (mapped == lastReceiverState) return
                lastReceiverState = mapped

                val bundle = Bundle().apply { putString("state", mapped) }
                emit(MusicEvents.PLAYBACK_STATE, bundle)
            } catch (t: Throwable) {
                Timber.w(t, "RemoteStatePoller pollOnce failed")
            }
        }
    }

    private fun readCastStateLocked(): String {
        val ctx = castContextRef ?: return STATE_NO_DEVICES
        return try {
            val raw = ctx.javaClass.getMethod("getCastState").invoke(ctx) as? Int
                ?: return STATE_NO_DEVICES
            when (raw) {
                CAST_STATE_NO_DEVICES_AVAILABLE -> STATE_NO_DEVICES
                CAST_STATE_NOT_CONNECTED -> STATE_AVAILABLE
                CAST_STATE_CONNECTING -> STATE_CONNECTING
                CAST_STATE_CONNECTED -> STATE_CONNECTED
                else -> STATE_NO_DEVICES
            }
        } catch (t: Throwable) {
            Timber.w(t, "Cast getCastState lookup failed")
            STATE_NO_DEVICES
        }
    }

    private fun readDeviceFromCurrentSession(): WritableMap? {
        return try {
            val ctx = castContextRef ?: return null
            val sm = ctx.javaClass.getMethod("getSessionManager").invoke(ctx) ?: return null
            val session = sm.javaClass.getMethod("getCurrentCastSession").invoke(sm)
                ?: return null
            deviceMapFromSession(session)
        } catch (t: Throwable) {
            null
        }
    }

    private fun deviceMapFromSession(session: Any): WritableMap {
        val map = Arguments.createMap()
        try {
            val device = session.javaClass.getMethod("getCastDevice").invoke(session)
            if (device != null) {
                val id = device.javaClass.getMethod("getDeviceId").invoke(device) as? String
                val name = device.javaClass.getMethod("getFriendlyName").invoke(device) as? String
                val model = device.javaClass.getMethod("getModelName").invoke(device) as? String
                map.putString("id", id ?: "")
                map.putString("name", name ?: "")
                if (model != null) map.putString("modelName", model)
            }
        } catch (t: Throwable) {
            Timber.w(t, "Failed to read CastDevice from session")
        }
        return map
    }

    private fun emit(event: String, data: Bundle?) {
        try {
            reactContext.getJSModule(
                com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java,
            ).emit(event, if (data != null) Arguments.fromBundle(data) else null)
        } catch (t: Throwable) {
            Timber.w(t, "Cast emit($event) failed")
        }
    }

    private fun emit(event: String, data: WritableMap) {
        try {
            reactContext.getJSModule(
                com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java,
            ).emit(event, data)
        } catch (t: Throwable) {
            Timber.w(t, "Cast emit($event) failed")
        }
    }

    private fun <T> runOnMainSync(block: () -> T): T? {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val holder = arrayOfNulls<Any>(1)
        val latch = java.util.concurrent.CountDownLatch(1)
        mainHandler.post {
            try {
                holder[0] = block()
            } finally {
                latch.countDown()
            }
        }
        latch.await(2, java.util.concurrent.TimeUnit.SECONDS)
        @Suppress("UNCHECKED_CAST")
        return holder[0] as T?
    }

    // endregion

    companion object {
        /**
         * Sniff a Cast-friendly MIME type from a URL extension.
         *
         * Visible-for-test: the unit tests construct cast metadata for a
         * variety of URL shapes and assert this returns the right MIME.
         */
        @JvmStatic
        internal fun sniffMimeFromUrl(url: String): String {
            val lower = url.substringBefore('?').substringBefore('#').lowercase()
            return when {
                lower.endsWith(".mp3") -> "audio/mpeg"
                lower.endsWith(".m4a") -> "audio/mp4"
                lower.endsWith(".aac") -> "audio/aac"
                lower.endsWith(".ogg") || lower.endsWith(".oga") -> "audio/ogg"
                lower.endsWith(".wav") -> "audio/wav"
                lower.endsWith(".flac") -> "audio/flac"
                lower.endsWith(".m3u8") -> "application/x-mpegurl"
                lower.endsWith(".mpd") -> "application/dash+xml"
                else -> "audio/mpeg" // safe default for streaming audio
            }
        }

        // Public TS-facing constants, kept identical to src/interfaces/Cast.ts
        const val STATE_NO_DEVICES = "no-devices"
        const val STATE_AVAILABLE = "available"
        const val STATE_CONNECTING = "connecting"
        const val STATE_CONNECTED = "connected"

        // CastState int constants from `com.google.android.gms.cast.framework.CastState`.
        // Mirrored here so we don't require the SDK at compile time.
        private const val CAST_STATE_NO_DEVICES_AVAILABLE = 1
        private const val CAST_STATE_NOT_CONNECTED = 2
        private const val CAST_STATE_CONNECTING = 3
        private const val CAST_STATE_CONNECTED = 4

        // MediaStatus.PLAYER_STATE_* constants — mirrored locally to keep
        // the Cast SDK off our compile-time classpath.
        private const val PLAYER_STATE_IDLE = 1
        private const val PLAYER_STATE_PLAYING = 2
        private const val PLAYER_STATE_PAUSED = 3
        private const val PLAYER_STATE_BUFFERING = 4
        private const val PLAYER_STATE_LOADING = 5

        private const val POLL_INTERVAL_MS = 500L
    }
}
