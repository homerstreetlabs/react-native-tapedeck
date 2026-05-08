package com.doublesymmetry.trackplayer.cast

import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.doublesymmetry.trackplayer.BuildConfig
import com.doublesymmetry.trackplayer.module.MusicEvents
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import timber.log.Timber

/**
 * Bridge between [com.doublesymmetry.trackplayer.module.MusicModule] and
 * the Google Cast SDK.
 *
 * **Why reflection?** The `play-services-cast-framework` dependency is
 * gated behind the `react_native_audio_player_enable_cast` Gradle flag. When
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

    init {
        sdkAvailable = BuildConfig.ENABLE_CAST && tryInitCastContext()
        if (BuildConfig.ENABLE_CAST && !sdkAvailable) {
            Timber.w(
                "Cast SDK requested via Gradle flag but runtime init failed; falling back to no-op",
            )
        }
    }

    // region public API used by MusicModule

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
                val mediaRouter = ctx.javaClass
                    .getMethod("getMergedSelector")
                    .let { /* unused — we use the framework's session manager */ }
                @Suppress("UNCHECKED_CAST")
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

    // endregion

    // region private helpers

    private fun tryInitCastContext(): Boolean {
        return try {
            val cls = Class.forName("com.google.android.gms.cast.framework.CastContext")
            val getShared = cls.getMethod("getSharedInstance", Context::class.java)
            castContextRef = getShared.invoke(null, context.applicationContext)
            registerStateListener()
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
    }
}
