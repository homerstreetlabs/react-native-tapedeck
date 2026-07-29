import AVFoundation
import Foundation
import SwiftAudioEx

/// Live-edge helpers.
///
/// The "live edge" is the newest playable moment of a live stream.
/// After a pause — or a long enough buffering stall — the playhead
/// falls behind it, and resuming replays audio that is no longer what's
/// on air. Snapping back means seeking to the end of the item's
/// seekable range.
enum LiveEdge {

    /// Locate the underlying `AVPlayer` via Swift reflection.
    ///
    /// Path: `player -> wrapper (AVPlayerWrapperProtocol) -> avPlayer`.
    /// Both fields are non-public in SwiftAudioEx 1.1.0. This mirrors
    /// the identical helpers in `CachePlaybackController` and
    /// `PreloadSwapInController`; all three should be consolidated if
    /// SwiftAudioEx ever exposes the player publicly.
    static func resolveAVPlayer(from player: AnyObject) -> AVPlayer? {
        var mirror: Mirror? = Mirror(reflecting: player)
        var wrapper: Any?
        while let m = mirror {
            for child in m.children where child.label == "wrapper" {
                wrapper = child.value
                break
            }
            if wrapper != nil { break }
            mirror = m.superclassMirror
        }
        guard let wrapper = wrapper else { return nil }

        let wrapperMirror = Mirror(reflecting: wrapper)
        for child in wrapperMirror.children {
            if child.label == "avPlayer", let avPlayer = child.value as? AVPlayer {
                return avPlayer
            }
        }
        return nil
    }

    /// The live edge of `item` — the end of its last seekable range.
    ///
    /// Returns `nil` when the item reports no usable seekable range. A
    /// stream that can't be seeked at all has no edge to snap to, and
    /// callers should treat that as "nothing to do" rather than an
    /// error.
    static func edge(of item: AVPlayerItem) -> CMTime? {
        guard let last = item.seekableTimeRanges.last?.timeRangeValue else {
            return nil
        }
        let end = CMTimeRangeGetEnd(last)
        guard end.isValid, !end.isIndefinite else { return nil }
        return end
    }

    /// Snap the player's current item to its live edge.
    ///
    /// Returns `true` when a seek was actually issued. Playback state is
    /// preserved — `AVPlayer.seek` does not change `rate`, so a paused
    /// player stays paused (at the edge) and a playing one keeps
    /// playing.
    @discardableResult
    static func snap(player: AnyObject) -> Bool {
        guard
            let avPlayer = resolveAVPlayer(from: player),
            let item = avPlayer.currentItem,
            let target = edge(of: item)
        else {
            return false
        }
        avPlayer.seek(to: target)
        return true
    }
}
