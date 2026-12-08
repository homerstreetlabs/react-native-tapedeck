package com.homerstreetlabs.tapedeck.audioroute

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Arguments
import java.util.concurrent.atomic.AtomicReference

/**
 * Mirrors the current set of active audio output devices and notifies
 * a listener when the set changes. The mirror is read synchronously
 * from `getAudioRoute`, so JS render paths don't pay for an async hop.
 *
 * Subscribes via `AudioManager.registerAudioDeviceCallback` (API 23+);
 * the host app's minSdk is well above this so no compatibility branch.
 */
class AudioRouteMonitor(private val context: Context) {

    /** Functional listener — set by MusicModule to forward to JS. */
    var onRouteChanged: ((bundle: Bundle) -> Unit)? = null

    private val audioManager =
        context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    /**
     * Atomic mirror so the sync TurboModule getter reads it without
     * locking. Updated on every device-list change.
     */
    private val mirror = AtomicReference<List<Bundle>>(emptyList())

    private val mainHandler = Handler(Looper.getMainLooper())

    private val callback = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) {
            refresh(reason = "newDeviceAvailable")
        }

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) {
            refresh(reason = "oldDeviceUnavailable")
        }
    }

    /**
     * Begin monitoring. Idempotent — re-registering with the same
     * callback is a no-op on AudioManager. Snapshots once on start so
     * the mirror is populated even if no change fires before the first
     * read.
     */
    fun start() {
        refresh(reason = "unknown")
        audioManager.registerAudioDeviceCallback(callback, mainHandler)
    }

    fun stop() {
        audioManager.unregisterAudioDeviceCallback(callback)
    }

    /** Sync mirror read — outputs only. */
    fun snapshotOutputs(): List<Bundle> = mirror.get()

    /** Re-queries the system for inputs + outputs. */
    fun snapshotFull(): Bundle {
        val inputs = describe(
            audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS)
        )
        val outputs = describe(
            audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        )
        return Bundle().apply {
            putParcelableArrayList("inputs", ArrayList(inputs))
            putParcelableArrayList("outputs", ArrayList(outputs))
        }
    }

    private fun refresh(reason: String) {
        val outputs = describe(audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS))
        mirror.set(outputs)
        val payload = Bundle().apply {
            putParcelableArrayList("outputs", ArrayList(outputs))
            putString("reason", reason)
        }
        onRouteChanged?.invoke(payload)
    }

    private fun describe(devices: Array<AudioDeviceInfo>): List<Bundle> {
        // Only surface devices that can actually receive audio. The
        // sink set excludes microphones and other input-only types.
        return devices
            .filter { it.isSink }
            .map { device ->
                Bundle().apply {
                    putString("uid", device.id.toString())
                    putString("name", device.productName?.toString() ?: "")
                    putString("type", normalize(device.type))
                    putBoolean("isActive", true)
                }
            }
    }

    @Suppress("DEPRECATION")
    private fun normalize(type: Int): String {
        return when (type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "builtInSpeaker"
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "builtInReceiver"
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "headphones"
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetoothA2DP"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "bluetoothHFP"
            AudioDeviceInfo.TYPE_USB_DEVICE,
            AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_ACCESSORY -> "usbAudio"
            AudioDeviceInfo.TYPE_HDMI,
            AudioDeviceInfo.TYPE_HDMI_ARC -> "hdmi"
            AudioDeviceInfo.TYPE_LINE_ANALOG,
            AudioDeviceInfo.TYPE_LINE_DIGITAL -> "lineOut"
            else -> {
                // CarPlay/Android Auto maps via newer constants on API 31+;
                // BLE Audio is API 31+. Probe by name to avoid branching.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    when (type) {
                        AudioDeviceInfo.TYPE_BLE_HEADSET,
                        AudioDeviceInfo.TYPE_BLE_SPEAKER -> return "bluetoothLE"
                        // Android Auto reports projection over USB / aux,
                        // which falls into the carAudio bucket here.
                        AudioDeviceInfo.TYPE_BUS -> return "carAudio"
                    }
                }
                "other"
            }
        }
    }

    /**
     * Snapshot once without subscribing — used by the async getter
     * before `start()` has been called (e.g. before setupPlayer).
     */
    fun snapshotOutputsFresh(): List<Bundle> {
        return describe(audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS))
    }
}
