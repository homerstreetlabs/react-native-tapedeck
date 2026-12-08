package com.homerstreetlabs.tapedeck.service

import android.os.Handler
import android.os.Looper
import java.util.concurrent.CopyOnWriteArraySet

/**
 * The `remote-*` events that have a listener in the running JS runtime.
 *
 * Kept per process rather than on [MusicService]: the playback service
 * registers its listeners as soon as JS starts, which is often before
 * the module has bound the service.
 */
internal object JsRemoteListeners {
    @Volatile
    var events: Set<String> = emptySet()
        private set

    /** Whether JS has reported its listeners since the runtime started. */
    @Volatile
    var reported: Boolean = false
        private set

    private val mainHandler = Handler(Looper.getMainLooper())
    private val reportObservers = CopyOnWriteArraySet<Runnable>()

    fun report(events: Set<String>) {
        this.events = events
        reported = true
        reportObservers.forEach { mainHandler.post(it) }
    }

    fun reset() {
        events = emptySet()
        reported = false
    }

    /** [observer] runs on the main thread after every [report]. */
    fun addReportObserver(observer: Runnable) {
        reportObservers.add(observer)
    }

    fun removeReportObserver(observer: Runnable) {
        reportObservers.remove(observer)
        mainHandler.removeCallbacks(observer)
    }
}
