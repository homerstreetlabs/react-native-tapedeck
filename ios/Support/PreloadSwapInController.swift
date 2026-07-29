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
// `event.currentItem` listener on the existing player and swap the
// underlying `AVPlayer`'s current item.
//
// Access note: this used to walk `player -> wrapper -> avPlayer` with
// Swift `Mirror` reflection, because SwiftAudioEx was a separate module
// and both hops were internal/fileprivate — unreachable at any access
// level. SwiftAudioEx is now vendored in-tree, so the same path is a
// plain property read via `AudioPlayer.underlyingAVPlayer`.
//
// Failure semantics: `underlyingAVPlayer` is optional, so if it is ever
// nil the swap-in becomes a no-op and SwiftAudioEx's cold path runs
// unchanged. Apps that don't call `preloadNext` see zero behavioral
// difference.
//
// Race with SwiftAudioEx's async asset load: SwiftAudioEx's
// `AVPlayerWrapper.load()` kicks off `loadValuesAsynchronously(forKeys:)`
// when `super.load(item:)` is invoked from `QueuedAudioPlayer
// .onCurrentItemChanged()`. The completion handler eventually calls
// `avPlayer.replaceCurrentItem(with: coldItem)`. We cancel that
// in-flight load before swapping so the cold completion never fires.
// Idempotency: we record the URL of the most recent swap-in and skip a
// second swap for the same URL if the listener fires more than once
// during a transient state.

import Foundation
import AVFoundation

public final class PreloadSwapInController {
    private weak var player: QueuedAudioPlayer?
    private weak var preloader: Preloader?

    private var lastSwappedURL: URL?

    /// Test-only override for the resolved `AVPlayer`. Set exclusively by
    /// `_testInjectAVPlayer` so unit tests can supply a fake without a
    /// real player; nil in production, where `avPlayer` reads through to
    /// the vendored wrapper.
    private var overrideAVPlayer: AVPlayer?

    /// The underlying `AVPlayer` we swap items into.
    private var avPlayer: AVPlayer? {
        overrideAVPlayer ?? player?.underlyingAVPlayer
    }

    public init(player: QueuedAudioPlayer, preloader: Preloader) {
        self.player = player
        self.preloader = preloader
        // SwiftAudioEx dispatches event listeners on an internal serial
        // event queue, not synchronously on the same call stack as
        // `super.load(item:)`. Re-dispatch to main because
        // `AVPlayer.replaceCurrentItem` must be invoked from the main
        // thread.
        player.event.currentItem.addListener(self) { [weak self] data in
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

        guard let url = resolveURL(for: item) else {
            lastSwappedURL = nil
            return
        }

        if let lastURL = lastSwappedURL, lastURL == url { return }

        guard let warmItem = preloader.warmItem(forURL: url) else {
            lastSwappedURL = nil
            return
        }
        guard let avPlayer = avPlayer else { return }

        cancelInFlightColdLoad()

        avPlayer.replaceCurrentItem(with: warmItem)
        lastSwappedURL = url
        preloader.evictWarmItem(forURL: url)
    }

    /// Cancel the wrapper's in-flight cold load, if any, so the async key
    /// load we are about to supersede stops fetching. No-op when there is
    /// no asset in flight.
    private func cancelInFlightColdLoad() {
        player?.underlyingAsset?.cancelLoading()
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

    /// Test-only override: lets tests inject a fake AVPlayer instead of
    /// resolving the real one through the vendored wrapper.
    func _testInjectAVPlayer(_ player: AVPlayer) {
        overrideAVPlayer = player
    }
}
#endif
