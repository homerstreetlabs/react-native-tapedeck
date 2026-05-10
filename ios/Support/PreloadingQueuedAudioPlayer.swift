// PreloadingQueuedAudioPlayer.swift
//
// Subclass of `SwiftAudioEx.QueuedAudioPlayer` that wires the B3 follow-up
// "warm-item swap-in" path. Whenever the queue advances to a track whose URL
// has a warmed `AVPlayerItem` held in `Preloader`, we swap that warm item
// into the underlying `AVPlayer` ahead of (or alongside) SwiftAudioEx's
// regular cold-load flow so the next track starts playing in <100ms instead
// of incurring a full asset round-trip.
//
// Architectural call (chosen for this PR): approach (b) from the spec —
// "pre-replace the AVPlayer's current item via `replaceCurrentItem`, on
// track change". We reach into the internal `AVPlayer` instance via Swift's
// `Mirror` reflection because SwiftAudioEx 1.1.0's `AVPlayerWrapper` and its
// `avPlayer` field are both `internal`/`fileprivate` and there is no public
// extension point. This is intentionally *minimal* — the alternative
// (vendoring & patching SwiftAudioEx) is a separate, much larger PR.
//
// Failure semantics: every reflection step is guarded. If any step returns
// nil the swap-in becomes a no-op and SwiftAudioEx's cold path runs
// unchanged. Apps that don't call `preloadNext` see zero behavioral
// difference.
//
// Race with SwiftAudioEx's async asset load: SwiftAudioEx's
// `AVPlayerWrapper.load()` kicks off `loadValuesAsynchronously(forKeys:)`
// when `super.load(item:)` is invoked from `QueuedAudioPlayer
// .onCurrentItemChanged()`. The completion handler eventually calls
// `avPlayer.replaceCurrentItem(with: coldItem)`. If our swap-in fires first
// (synchronous, on the same call stack as the `event.currentItem` listener),
// the warm item starts playing immediately. The later cold completion is
// benign in steady-state because SwiftAudioEx guards on
// `pendingAsset != self.asset`. We additionally track our latest swap-in
// and ignore any subsequent same-URL swaps so a flapping AVPlayer item does
// not bounce back to cold.

import Foundation
import AVFoundation
import SwiftAudioEx

public class PreloadingQueuedAudioPlayer: QueuedAudioPlayer {
    /// External preload bucket. Set after init.
    public weak var preloader: Preloader?

    /// Records the URL we most recently swapped in so we don't double-swap
    /// when SwiftAudioEx's later observers fire `event.currentItem` again
    /// for what is effectively the same track.
    private var lastSwappedURL: URL?

    /// Swift `Mirror`-extracted handle to the underlying `AVPlayer`. Computed
    /// lazily on first use because the wrapper exists from `init` but we want
    /// to defer the reflection cost / failure surface until the first track
    /// actually changes. Once non-nil, cached for the life of the player.
    private var cachedAVPlayer: AVPlayer?

    public override init(
        nowPlayingInfoController: NowPlayingInfoControllerProtocol = NowPlayingInfoController(),
        remoteCommandController: RemoteCommandController = RemoteCommandController()
    ) {
        super.init(
            nowPlayingInfoController: nowPlayingInfoController,
            remoteCommandController: remoteCommandController
        )
        // Listen to our own currentItem event. SwiftAudioEx dispatches
        // listeners on an internal serial event queue, not synchronously on
        // the same call stack as `super.load(item:)`, but we re-dispatch to
        // main below because `AVPlayer.replaceCurrentItem` must be invoked
        // from the main thread.
        event.currentItem.addListener(self) { [weak self] data in
            DispatchQueue.main.async {
                self?.handleCurrentItemChanged(item: data.item)
            }
        }
    }

    /// Try to swap the underlying `AVPlayer.currentItem` with a warm
    /// `AVPlayerItem` held by the preloader for this track's URL. No-op if
    /// any of:
    ///  - no preloader is wired
    ///  - the new item has no resolvable URL
    ///  - the preloader has no warm slot for that URL
    ///  - reflection fails to locate the AVPlayer (shouldn't happen on the
    ///    pinned SwiftAudioEx 1.1.0, but we degrade gracefully)
    ///  - we already swapped the same URL once (idempotency)
    private func handleCurrentItemChanged(item: AudioItem?) {
        guard let item = item else {
            lastSwappedURL = nil
            return
        }
        guard let preloader = preloader else { return }

        let url = resolveURL(for: item)
        guard let url = url else {
            lastSwappedURL = nil
            return
        }

        // Idempotency: don't swap the same URL twice in a row. Track changes
        // can fire `currentItem` multiple times during transient states.
        // (When the URL differs from the last swap, we'll fall through and
        // re-evaluate; if no warm item exists for the new URL we clear the
        // marker below.)
        if let lastURL = lastSwappedURL, lastURL == url { return }

        guard let warmItem = preloader.warmItem(forURL: url) else {
            // No warm item for this URL — leave the cold path alone and
            // forget any previous swap so a future re-visit of an old URL
            // can be re-swapped if it gets re-preloaded.
            lastSwappedURL = nil
            return
        }
        guard let avPlayer = resolveAVPlayer() else { return }

        // Cancel SwiftAudioEx's in-flight cold asset load before swapping.
        // The wrapper's load() schedules
        // `loadValuesAsynchronously(forKeys: ["playable"])` on a fresh
        // `AVURLAsset`, then on completion calls `replaceCurrentItem(with:
        // coldItem)`. If we don't cancel that, the cold replacement would
        // overwrite our warm swap-in once the async load finishes. Cancelling
        // pushes the asset's playable status to `.cancelled` which makes the
        // wrapper's completion handler hit the `case .cancelled` early-return
        // branch — no cold `replaceCurrentItem` ever happens.
        cancelInFlightColdLoad()

        // Swap. Eviction from the preloader transfers ownership of the
        // AVPlayerItem to the AVPlayer; the preloader's slot is no longer
        // needed and freeing it avoids leaking the item.
        avPlayer.replaceCurrentItem(with: warmItem)
        lastSwappedURL = url
        preloader.evictWarmItem(forURL: url)
    }

    /// Read the wrapper's in-flight `AVAsset` (if any) via reflection and
    /// cancel its async key loads. No-op if reflection misses or there is
    /// no in-flight asset.
    private func cancelInFlightColdLoad() {
        // `wrapper -> asset` (via reflection — same path-shape as resolveAVPlayer)
        var mirror: Mirror? = Mirror(reflecting: self)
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
            // The wrapper stores asset as `Optional<AVAsset>`. A simple
            // `as? AVAsset` cast unwraps a single Optional layer.
            if let asset = child.value as? AVAsset {
                asset.cancelLoading()
            }
            return
        }
    }

    private func resolveURL(for item: AudioItem) -> URL? {
        // Prefer our typed `Track`'s `MediaURL` when available — it preserves
        // file vs stream semantics. Fall back to a parse of the source string
        // for any third-party `AudioItem` implementation.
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
    /// Path: `self -> wrapper (AVPlayerWrapperProtocol) -> avPlayer (AVPlayer)`.
    /// Both intermediate fields are non-public in SwiftAudioEx 1.1.0; if a
    /// future SwiftAudioEx revision exposes the AVPlayer publicly, this
    /// helper should be replaced with a direct accessor.
    fileprivate func resolveAVPlayer() -> AVPlayer? {
        if let cached = cachedAVPlayer { return cached }

        // Walk up our class chain — `AudioPlayer` declares `wrapper`.
        var mirror: Mirror? = Mirror(reflecting: self)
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

        // The wrapper's AVPlayer field is named `avPlayer`.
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
extension PreloadingQueuedAudioPlayer {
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
