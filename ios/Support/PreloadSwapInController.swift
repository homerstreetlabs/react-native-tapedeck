// PreloadSwapInController.swift
//
// Wires the B3 follow-up "warm-item swap-in" path. Whenever the queue
// advances to a track whose URL has a warmed `AVPlayerItem` held in
// `Preloader`, we swap that warm item into the underlying `AVPlayer`
// ahead of (or alongside) SwiftAudioEx's regular cold-load flow so the
// next track starts playing in <100ms instead of incurring a full asset
// round-trip.
//
// Architectural call: composition (not subclassing). `QueuedAudioPlayer`
// from SwiftAudioEx 1.1.0 is `public` but not `open`, so Swift refuses
// cross-module subclasses. Instead, we register an `event.currentItem`
// listener on the existing player and reach into its private
// `wrapper -> avPlayer` field via Swift `Mirror` reflection because both
// hops are `internal`/`fileprivate` and there is no public extension
// point. This is intentionally minimal — the alternative (vendoring &
// patching SwiftAudioEx) is a separate, much larger PR.
//
// Failure semantics: every reflection step is guarded. If any step
// returns nil the swap-in becomes a no-op and SwiftAudioEx's cold path
// runs unchanged. Apps that don't call `preloadNext` see zero behavioral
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
import SwiftAudioEx

public final class PreloadSwapInController {
    private weak var player: QueuedAudioPlayer?
    private weak var preloader: Preloader?

    private var lastSwappedURL: URL?
    private var cachedAVPlayer: AVPlayer?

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
        guard let avPlayer = resolveAVPlayer() else { return }

        cancelInFlightColdLoad()

        avPlayer.replaceCurrentItem(with: warmItem)
        lastSwappedURL = url
        preloader.evictWarmItem(forURL: url)
    }

    /// Read the wrapper's in-flight `AVAsset` (if any) via reflection
    /// and cancel its async key loads. No-op if reflection misses.
    private func cancelInFlightColdLoad() {
        guard let player = player else { return }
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
        guard let wrapper = wrapper else { return }
        let wrapperMirror = Mirror(reflecting: wrapper)
        for child in wrapperMirror.children where child.label == "asset" {
            if let asset = child.value as? AVAsset {
                asset.cancelLoading()
            }
            return
        }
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

    /// Locate the underlying `AVPlayer` via Swift reflection.
    ///
    /// Path: `player -> wrapper (AVPlayerWrapperProtocol) -> avPlayer (AVPlayer)`.
    /// Both intermediate fields are non-public in SwiftAudioEx 1.1.0; if
    /// a future SwiftAudioEx revision exposes the AVPlayer publicly,
    /// this helper should be replaced with a direct accessor.
    private func resolveAVPlayer() -> AVPlayer? {
        if let cached = cachedAVPlayer { return cached }
        guard let player = player else { return nil }

        var mirror: Mirror? = Mirror(reflecting: player)
        var wrapper: Any?
        while let m = mirror {
            for child in m.children {
                if child.label == "wrapper" {
                    wrapper = child.value
                    break
                }
            }
            if wrapper != nil { break }
            mirror = m.superclassMirror
        }
        guard let wrapper = wrapper else { return nil }

        let wrapperMirror = Mirror(reflecting: wrapper)
        for child in wrapperMirror.children {
            if child.label == "avPlayer", let avPlayer = child.value as? AVPlayer {
                cachedAVPlayer = avPlayer
                return avPlayer
            }
        }
        return nil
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
    /// going through reflection.
    func _testInjectAVPlayer(_ player: AVPlayer) {
        cachedAVPlayer = player
    }
}
#endif
