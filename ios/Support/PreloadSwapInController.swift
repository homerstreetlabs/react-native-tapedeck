// PreloadSwapInController.swift
//
// Wires the B3 follow-up "warm-item swap-in" path. Whenever the queue
// advances to a track whose URL has a warmed `AVPlayerItem` held in
// `Preloader`, we swap that warm item into the underlying `AVPlayer`
// ahead of (or alongside) SwiftAudioEx's regular cold-load flow so the
// next track starts playing in <100ms instead of incurring a full asset
// round-trip.
//
// Architectural call: composition (not subclassing). We register an
// `event.currentItem` listener on the existing player and hand the warm
// item to `AVPlayerWrapper.replaceCurrentItem(with:)`, which observes it
// and applies the playback rate the way a cold load does.
//
// Access note: this used to walk `player -> wrapper -> avPlayer` with
// Swift `Mirror` reflection, because SwiftAudioEx was a separate module
// and both hops were internal/fileprivate — unreachable at any access
// level. SwiftAudioEx is now vendored in-tree, so the controller reaches
// the wrapper with a plain cast.
//
// Failure semantics: if `player.wrapper` is not an `AVPlayerWrapper`, the
// swap-in is a no-op and SwiftAudioEx's cold path runs unchanged. Apps
// that don't call `preloadNext` see zero behavioral difference.
//
// Race with SwiftAudioEx's async asset load: SwiftAudioEx's
// `AVPlayerWrapper.load()` kicks off `loadValuesAsynchronously(forKeys:)`
// when `super.load(item:)` is invoked from `QueuedAudioPlayer
// .onCurrentItemChanged()`. `replaceCurrentItem(with:)` cancels that load
// and adopts the warm item's asset, so a cold completion that is already
// queued sees a different asset and bails.
// Idempotency: we record the URL of the most recent swap-in and skip a
// second swap for the same URL if the listener fires more than once
// during a transient state.

import Foundation
import AVFoundation

public final class PreloadSwapInController {
    private weak var player: QueuedAudioPlayer?
    private weak var preloader: Preloader?

    private var lastSwappedURL: URL?

    public init(player: QueuedAudioPlayer, preloader: Preloader) {
        self.player = player
        self.preloader = preloader
        // SwiftAudioEx dispatches event listeners on an internal serial
        // event queue, not synchronously on the same call stack as
        // `super.load(item:)`. Re-dispatch to main because
        // `AVPlayer.replaceCurrentItem` must be invoked from the main
        // thread.
        player.event.currentItem.addListener(self) { [weak self] data in
            // A repeat-one loop keeps the item that is already playing.
            if data.reason == .repeatTrack { return }
            DispatchQueue.main.async {
                self?.handleCurrentItemChanged(item: data.item)
            }
        }
    }

    /// Try to swap the underlying `AVPlayer.currentItem` with a warm
    /// `AVPlayerItem` held by the preloader for this track's URL.
    private func handleCurrentItemChanged(item: AudioItem?) {
        guard let item = item else {
            lastSwappedURL = nil
            return
        }
        guard let preloader = preloader else { return }
        // A skip can come before this runs. That track has its own event.
        guard (player?.currentItem as AnyObject?) === (item as AnyObject) else { return }

        guard let url = resolveURL(for: item) else {
            lastSwappedURL = nil
            return
        }

        if let lastURL = lastSwappedURL, lastURL == url { return }

        guard let warmItem = preloader.warmItem(forURL: url) else {
            lastSwappedURL = nil
            return
        }
        guard let wrapper = player?.wrapper as? AVPlayerWrapper else { return }

        guard wrapper.replaceCurrentItem(with: warmItem, for: url) else { return }
        lastSwappedURL = url
        preloader.evictWarmItem(forURL: url)
    }

    private func resolveURL(for item: AudioItem) -> URL? {
        if let track = item as? Track {
            return track.url.value
        }
        let raw = item.getSourceUrl()
        if item.getSourceType() == .file {
            return URL(fileURLWithPath: raw)
        }
        return URL(string: raw)
    }

}

// MARK: - Test hooks
#if DEBUG
extension PreloadSwapInController {
    /// Test-only entry point so unit tests can drive the swap-in path
    /// without standing up a full `QueuedAudioPlayer` queue.
    func _testHandleCurrentItemChanged(item: AudioItem?) {
        handleCurrentItemChanged(item: item)
    }
}
#endif
