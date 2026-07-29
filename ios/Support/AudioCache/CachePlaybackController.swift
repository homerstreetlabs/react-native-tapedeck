// CachePlaybackController.swift
//
// C1 follow-up: wires `AudioCache` into the playback path. Listens to
// `QueuedAudioPlayer.event.currentItem` and, on track activation, swaps
// the underlying `AVPlayer.currentItem` for an `AVPlayerItem` whose
// `AVURLAsset` is fronted by `CachingResourceLoaderDelegate`. After the
// swap, AVPlayer asks the delegate to serve byte-range reads from
// `AudioCache.shared` (disk-hit) or stream them from the network and
// write into the cache for next time.
//
// Coexistence with the B3 preload swap-in (PreloadSwapInController):
//  - If the preloader has already warmed an `AVPlayerItem` for the
//    current URL, `PreloadSwapInController` swaps that warm item in
//    first. The warm item is built by `Preloader`, which itself uses the
//    cache-fronted URL when the cache is enabled (see Preloader.swift).
//    In that case the cache controller observes the swap, sees the warm
//    item is already cache-fronted (custom-scheme URL), and bails.
//  - If no warm item exists, the cache controller does the swap itself.
//
// Architectural call (matches PreloadSwapInController): we do not own
// asset creation in SwiftAudioEx; we observe the current-item event and
// reach into the underlying `AVPlayer` via Swift `Mirror` reflection.
// Every reflection step is guarded — failures degrade to a no-op
// (cache disabled for the playback path; cold-load proceeds unchanged).
//
// Apps that never call `configureAudioCache` see zero behavioral
// difference because `AudioCache.shared.makeCachingURL(from:)` returns
// `nil` when the cache is disabled.

import Foundation
import AVFoundation

public final class CachePlaybackController {
    private weak var player: QueuedAudioPlayer?
    private weak var cache: AudioCache?

    // Strong refs: the resource-loader delegate must outlive the
    // `AVPlayerItem` it serves, and we don't own the player item. Keyed
    // by the cache key so a re-play of the same URL re-uses the
    // delegate (and its in-flight HTTP fetch, if any).
    private var delegates: [String: CachingResourceLoaderDelegate] = [:]

    // Idempotency: avoid double-swapping if the listener fires twice for
    // the same item.
    private var lastSwappedKey: String?

    // Reflected once and cached.
    private var cachedAVPlayer: AVPlayer?

    public init(player: QueuedAudioPlayer, cache: AudioCache) {
        self.player = player
        self.cache = cache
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

    /// Try to swap the underlying `AVPlayer.currentItem` with a
    /// cache-fronted `AVPlayerItem` for this track's URL.
    private func handleCurrentItemChanged(item: AudioItem?) {
        guard let item = item else {
            lastSwappedKey = nil
            return
        }
        guard let cache = cache else { return }

        guard let url = resolveURL(for: item) else { return }
        // Local file: nothing to cache.
        if url.isFileURL { return }
        // HLS/DASH/SmoothStreaming: never cache a manifest. Prefer the
        // app-declared track type over URL sniffing — HLS served from an
        // extensionless or redirecting endpoint has no `.m3u8` suffix to
        // detect, and cache-fronting it makes the track fail to play.
        if AudioCache.isStreamingManifest(url: url, trackType: (item as? Track)?.type) { return }
        // Live streams (Icecast / Shoutcast web radio): never cache.
        //
        // Three reasons, any one of which is disqualifying:
        //  1. The stream is endless and has no Content-Length, which
        //     `CachingResourceLoaderDelegate` requires to stage bytes
        //     into the cache.
        //  2. Swapping `AVPlayer.currentItem` out-of-band leaves
        //     SwiftAudioEx's `AVPlayerItemMetadataOutput` bound to the
        //     item it created, so ICY `StreamTitle` rotations stop
        //     reaching `receiveTimedMetadata` — the inline "now playing"
        //     title and artist freeze on the first song.
        //  3. Caching a live stream is meaningless: the bytes are never
        //     replayed.
        if (item as? Track)?.isLiveStream == true { return }

        // Compute the cache key. The Track may carry an explicit
        // `cacheKey` (Option B from docs/design/audio-cache.md) when
        // the JS layer applied `cacheKeyTransform`. If absent, the URL
        // itself is the key — matching the default keying behaviour.
        let key = (item as? Track)?.cacheKey ?? url.absoluteString
        guard let cachingURL = cache.makeCachingURL(from: url) else {
            // Cache disabled — no-op.
            return
        }

        // Idempotency: skip if we already swapped this item.
        if lastSwappedKey == key {
            return
        }

        guard let avPlayer = resolveAVPlayer() else { return }

        // If the underlying AVPlayer.currentItem is already cache-fronted
        // (e.g. the B3 preload swap-in installed a warm item built by
        // Preloader.swift), nothing to do.
        if let existing = avPlayer.currentItem,
           let urlAsset = existing.asset as? AVURLAsset,
           urlAsset.url.scheme?.hasPrefix("rnapcache+") == true {
            lastSwappedKey = key
            return
        }

        // Build a cache-fronted asset.
        let options = (item as? AssetOptionsProviding)?.getAssetOptions() ?? [:]
        let asset = AVURLAsset(url: cachingURL, options: options)
        let delegate = CachingResourceLoaderDelegate(
            cacheKey: key,
            upstreamURL: url,
            cache: cache
        )
        // The delegate is retained weakly by the resource loader, so we
        // hold it strongly here keyed by the cache key.
        delegates[key] = delegate
        asset.resourceLoader.setDelegate(delegate, queue: DispatchQueue(label: "com.rnap.audiocache.loader.\(AudioCache.hash(key))"))

        let newItem = AVPlayerItem(asset: asset)
        cancelInFlightColdLoad()
        avPlayer.replaceCurrentItem(with: newItem)
        lastSwappedKey = key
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
    /// Mirrors `PreloadSwapInController.resolveAVPlayer()`. Both fields
    /// are non-public in SwiftAudioEx 1.1.0.
    private func resolveAVPlayer() -> AVPlayer? {
        if let cached = cachedAVPlayer { return cached }
        guard let player = player else { return nil }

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
                cachedAVPlayer = avPlayer
                return avPlayer
            }
        }
        return nil
    }
}

// MARK: - Test hooks
#if DEBUG
extension CachePlaybackController {
    /// Test-only: drive the swap-in handler without standing up a real
    /// `QueuedAudioPlayer` queue.
    func _testHandleCurrentItemChanged(item: AudioItem?) {
        handleCurrentItemChanged(item: item)
    }

    /// Test-only: inject a fake AVPlayer instead of reflecting.
    func _testInjectAVPlayer(_ player: AVPlayer) {
        cachedAVPlayer = player
    }

    /// Test-only: peek the strong delegate map.
    func _testDelegates() -> [String: CachingResourceLoaderDelegate] {
        return delegates
    }

    /// Test-only: peek the last swapped key.
    var _testLastSwappedKey: String? { lastSwappedKey }
}
#endif
