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
// asset creation in SwiftAudioEx, so we observe the current-item event
// and replace the underlying `AVPlayer`'s item.
//
// Access note: this used to reach the player by walking
// `player -> wrapper -> avPlayer` with Swift `Mirror` reflection, because
// SwiftAudioEx was a separate module and both hops were
// internal/fileprivate. Now that it is vendored in-tree the same path is
// a plain property read via `AudioPlayer.underlyingAVPlayer`, which is
// still optional — a nil degrades to a no-op (cache disabled for the
// playback path; cold-load proceeds unchanged).
//
// Apps that never call `configureAudioCache` see zero behavioral
// difference because `AudioCache.shared.makeCachingURL(from:)` returns
// `nil` when the cache is disabled.

import Foundation
import AVFoundation

public final class CachePlaybackController {
    private weak var player: QueuedAudioPlayer?
    private weak var cache: AudioCache?

    // The resource-loader delegate is owned by the asset it serves (see
    // `CachingResourceLoaderDelegate.attach(to:queue:)`), so it lives
    // exactly as long as the item and its download is cancelled when the
    // item is released. Nothing is retained here per key.

    /// Keys whose upstream turned out to be a playlist or a live stream
    /// (no Content-Length). They are played without the cache from then
    /// on instead of paying a failed round trip on every activation.
    private var unsupportedKeys: Set<String> = []

    // Idempotency: avoid double-swapping if the listener fires twice for
    // the same item.
    private var lastSwappedKey: String?

    /// Runs while the player waits for audio. See `replaceStoppedDownload()`.
    private var stallTimer: Timer?
    private static let stallTimeout: TimeInterval = 10

    /// The underlying `AVPlayer`, read to tell whether its current item is
    /// already cache-fronted.
    private var avPlayer: AVPlayer? {
        player?.underlyingAVPlayer
    }

    public init(player: QueuedAudioPlayer, cache: AudioCache) {
        self.player = player
        self.cache = cache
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
        player.event.stateChange.addListener(self) { [weak self] _ in
            DispatchQueue.main.async {
                self?.updateStallTimer()
            }
        }
    }

    deinit {
        stallTimer?.invalidate()
    }

    private func updateStallTimer() {
        let state = player?.playerState
        guard state == .loading || state == .buffering else {
            stallTimer?.invalidate()
            stallTimer = nil
            return
        }
        guard stallTimer == nil else { return }
        stallTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            self?.replaceStoppedDownload()
        }
    }

    /// The player has run out of audio. If that is because the cache
    /// download stopped part-way, continue at the same position without
    /// the cache. AVPlayer then does its own requests, which can start
    /// anywhere in the file. The next play of the track tries the cache
    /// again.
    private func replaceStoppedDownload() {
        guard let track = player?.currentItem,
              let url = resolveURL(for: track),
              let asset = avPlayer?.currentItem?.asset as? AVURLAsset,
              let delegate = asset.resourceLoader.delegate as? CachingResourceLoaderDelegate,
              delegate.upstreamURL == url,
              delegate.hasStoppedDelivering(for: Self.stallTimeout) else { return }
        let options = (track as? AssetOptionsProviding)?.getAssetOptions() ?? [:]
        let item = AVPlayerItem(asset: AVURLAsset(url: url, options: options))
        (player?.wrapper as? AVPlayerWrapper)?.replaceCurrentItem(with: item, for: url, at: player?.currentTime)
    }

    /// Try to swap the underlying `AVPlayer.currentItem` with a
    /// cache-fronted `AVPlayerItem` for this track's URL.
    private func handleCurrentItemChanged(item: AudioItem?) {
        guard let item = item else {
            lastSwappedKey = nil
            return
        }
        guard let cache = cache else { return }
        // A skip can come before this runs. That track has its own event.
        guard (player?.currentItem as AnyObject?) === (item as AnyObject) else { return }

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
        // Two reasons, either one disqualifying:
        //  1. The stream is endless and has no Content-Length, which
        //     `CachingResourceLoaderDelegate` requires to stage bytes
        //     into the cache.
        //  2. Caching a live stream is meaningless: the bytes are never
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
        if unsupportedKeys.contains(key) {
            return
        }

        guard let avPlayer = avPlayer else { return }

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
        // The upstream fetch is ours, not AVFoundation's, so the track's
        // headers and user agent have to be applied to it explicitly.
        let rawHeaders = options["AVURLAssetHTTPHeaderFieldsKey"] as? [String: Any] ?? [:]
        let delegate = CachingResourceLoaderDelegate(
            cacheKey: key,
            upstreamURL: url,
            cache: cache,
            httpHeaders: rawHeaders.compactMapValues { $0 as? String },
            userAgent: (item as? Track)?.userAgent
        )
        // A playlist or live stream behind a plain URL can't be served
        // through the cache. Play it directly instead of failing the item.
        delegate.onUnsupportedResponse = { [weak self] in
            self?.playUncached(key: key, cachingURL: cachingURL, upstreamURL: url, options: options)
        }
        delegate.attach(to: asset, queue: DispatchQueue(label: "com.rnap.audiocache.loader.\(AudioCache.hash(key))"))

        let newItem = AVPlayerItem(asset: asset)
        if (player?.wrapper as? AVPlayerWrapper)?.replaceCurrentItem(with: newItem, for: url) == true {
            lastSwappedKey = key
        }
    }

    /// Replaces a cache-fronted item whose upstream turned out to be
    /// unsupported with a plain one. Runs on main. A no-op when that item
    /// is no longer the current one.
    private func playUncached(key: String, cachingURL: URL, upstreamURL: URL, options: [String: Any]) {
        unsupportedKeys.insert(key)
        guard let avPlayer = avPlayer,
              let current = avPlayer.currentItem,
              (current.asset as? AVURLAsset)?.url == cachingURL else { return }
        let item = AVPlayerItem(asset: AVURLAsset(url: upstreamURL, options: options))
        (player?.wrapper as? AVPlayerWrapper)?.replaceCurrentItem(with: item, for: upstreamURL)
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
extension CachePlaybackController {
    /// Test-only: drive the swap-in handler without standing up a real
    /// `QueuedAudioPlayer` queue.
    func _testHandleCurrentItemChanged(item: AudioItem?) {
        handleCurrentItemChanged(item: item)
    }

    /// Test-only: peek the keys that are played without the cache.
    var _testUnsupportedKeys: Set<String> { unsupportedKeys }

    /// Test-only: peek the last swapped key.
    var _testLastSwappedKey: String? { lastSwappedKey }
}
#endif
