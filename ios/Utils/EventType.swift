// Modified 2026-05-08 for react-native-audio-player: add SleepTimerExpired / SleepTimerTick events and Preload* events for B3.
import Foundation

enum EventType: String, CaseIterable {
    case RemoteDuck = "remote-duck"
    case RemoteSeek = "remote-seek"
    case RemoteNext = "remote-next"
    case RemotePrevious = "remote-previous"
    case RemoteStop = "remote-stop"
    case RemotePause = "remote-pause"
    case RemotePlay = "remote-play"
    case RemoteJumpForward = "remote-jump-forward"
    case RemoteJumpBackward = "remote-jump-backward"
    case RemoteLike = "remote-like"
    case RemoteDislike = "remote-dislike"
    case RemoteBookmark = "remote-bookmark"
    case PlaybackError = "playback-error"
    case PlaybackQueueEnded = "playback-queue-ended"
    case PlaybackActiveTrackChanged = "playback-active-track-changed"
    case PlaybackState = "playback-state"
    case PlaybackProgressUpdated = "playback-progress-updated"
    case PlaybackPlayWhenReadyChanged = "playback-play-when-ready-changed"
    case SleepTimerChanged = "sleep-timer-changed"
    case SleepTimerComplete = "sleep-timer-complete"
    case SleepTimerExpired = "sleep-timer-expired"
    case SleepTimerTick = "sleep-timer-tick"
    case MetadataChapterReceived = "metadata-chapter-received"
    case MetadataTimedReceived = "metadata-timed-received"
    case MetadataCommonReceived = "metadata-common-received"
    case MediaMetadataChanged = "media-metadata-changed"
    case PreloadProgress = "preload-progress"
    case PreloadCompleted = "preload-completed"
    case PreloadFailed = "preload-failed"
    case AudioRouteChanged = "audio-route-changed"

    static func allRawValues() -> [String] {
        return allCases.map { $0.rawValue }
    }
}
