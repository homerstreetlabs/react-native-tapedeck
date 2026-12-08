import Foundation
import UIKit

/// Keeps the app running in the background while a JS listener's promise
/// is pending, so an async handler that awaits before it calls `play()`
/// still runs with the screen off. The task ends when the listener
/// settles, after `limit` seconds, or when the system expires it.
final class PendingListenerTask {
    private let limit: TimeInterval
    private var task: UIBackgroundTaskIdentifier = .invalid
    private var timeout: DispatchWorkItem?

    init(limit: TimeInterval = 5) {
        self.limit = limit
    }

    deinit {
        timeout?.cancel()
        if task != .invalid {
            UIApplication.shared.endBackgroundTask(task)
        }
    }

    func setPending(_ pending: Bool) {
        DispatchQueue.main.async { [weak self] in
            if pending {
                self?.begin()
            } else {
                self?.end()
            }
        }
    }

    func end() {
        timeout?.cancel()
        timeout = nil
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }

    private func begin() {
        guard task == .invalid else {
            restartTimeout()
            return
        }
        var started = UIBackgroundTaskIdentifier.invalid
        started = UIApplication.shared.beginBackgroundTask(withName: "TrackPlayer listener") { [weak self] in
            // The system ends the app if an expired task stays open, and
            // this object may already be gone.
            UIApplication.shared.endBackgroundTask(started)
            self?.forget(started)
        }
        guard started != .invalid else { return }
        task = started
        restartTimeout()
    }

    private func restartTimeout() {
        timeout?.cancel()
        let timeout = DispatchWorkItem { [weak self] in self?.end() }
        self.timeout = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + limit, execute: timeout)
    }

    private func forget(_ expired: UIBackgroundTaskIdentifier) {
        guard task == expired else { return }
        timeout?.cancel()
        timeout = nil
        task = .invalid
    }
}
