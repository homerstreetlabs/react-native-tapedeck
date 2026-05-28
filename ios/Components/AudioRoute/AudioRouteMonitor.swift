import AVFoundation
import Foundation

/// Mirrors the current `AVAudioSession` output route and emits an
/// `audio-route-changed` event whenever it changes. The mirror is read
/// synchronously from `getAudioRoute`, so JS hooks can render the
/// current route on first paint without waiting for an async hop.
@objc(RNAudioPlayerAudioRouteMonitor)
class AudioRouteMonitor: NSObject {

    /// Single shared instance — the route is process-wide, no point
    /// in monitoring per-player. Lazily created on first access.
    @objc static let shared = AudioRouteMonitor()

    /// Closure the TrackPlayer module sets so route-change events can
    /// be forwarded to JS. Nil before the module attaches.
    @objc var onRouteChanged: ((_ payload: [String: Any]) -> Void)?

    /// Volatile mirror of the currently active output ports. Read by
    /// the sync TurboModule getter `getAudioRoute`.
    private let lock = NSLock()
    private var _currentOutputs: [[String: Any]] = []

    private override init() {
        super.init()
        // Snapshot the current route before subscribing so the mirror
        // is populated even if no change fires before the first read.
        refreshMirror(reason: "unknown")
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRouteChange(_:)),
            name: AVAudioSession.routeChangeNotification,
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    /// Returns the current outputs (sync read of the mirror).
    @objc func snapshotOutputs() -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        return _currentOutputs
    }

    /// Returns inputs + outputs by re-querying AVAudioSession directly.
    @objc func snapshotFull() -> [String: Any] {
        let session = AVAudioSession.sharedInstance()
        let outputs = session.currentRoute.outputs.map { describe(port: $0) }
        let inputs = session.currentRoute.inputs.map { describe(port: $0) }
        return ["inputs": inputs, "outputs": outputs]
    }

    @objc private func handleRouteChange(_ notification: Notification) {
        let reason = routeChangeReason(from: notification)
        refreshMirror(reason: reason)
    }

    private func refreshMirror(reason: String) {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
            .map { describe(port: $0) }
        lock.lock()
        _currentOutputs = outputs
        lock.unlock()
        onRouteChanged?(["outputs": outputs, "reason": reason])
    }

    private func describe(port: AVAudioSessionPortDescription) -> [String: Any] {
        return [
            "uid": port.uid,
            "name": port.portName,
            "type": normalize(portType: port.portType),
            "isActive": true,
        ]
    }

    private func normalize(portType: AVAudioSession.Port) -> String {
        switch portType {
        case .builtInSpeaker: return "builtInSpeaker"
        case .builtInReceiver: return "builtInReceiver"
        case .headphones: return "headphones"
        case .bluetoothA2DP: return "bluetoothA2DP"
        case .bluetoothHFP: return "bluetoothHFP"
        case .bluetoothLE: return "bluetoothLE"
        case .airPlay: return "airPlay"
        case .carAudio: return "carAudio"
        case .usbAudio: return "usbAudio"
        case .HDMI: return "hdmi"
        case .lineOut: return "lineOut"
        default: return "other"
        }
    }

    private func routeChangeReason(from notification: Notification) -> String {
        guard
            let reasonValue = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            let reason = AVAudioSession.RouteChangeReason(rawValue: reasonValue)
        else {
            return "unknown"
        }
        switch reason {
        case .newDeviceAvailable: return "newDeviceAvailable"
        case .oldDeviceUnavailable: return "oldDeviceUnavailable"
        case .categoryChange: return "categoryChange"
        case .override: return "override"
        case .wakeFromSleep: return "wakeFromSleep"
        case .noSuitableRouteForCategory: return "noSuitableRouteForCategory"
        case .routeConfigurationChange: return "routeConfigurationChange"
        default: return "unknown"
        }
    }
}
