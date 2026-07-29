import AVFoundation
import Foundation

/// Live-edge helpers.
///
/// The "live edge" is the newest playable moment of a live stream.
/// After a pause — or a long enough buffering stall — the playhead
/// falls behind it, and resuming replays audio that is no longer what's
/// on air. Snapping back means seeking to the end of the item's
/// seekable range.
enum LiveEdge {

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
    static func snap(player: AudioPlayer) -> Bool {
        guard
            let avPlayer = player.underlyingAVPlayer,
            let item = avPlayer.currentItem,
            let target = edge(of: item)
        else {
            return false
        }
        avPlayer.seek(to: target)
        return true
    }
}
