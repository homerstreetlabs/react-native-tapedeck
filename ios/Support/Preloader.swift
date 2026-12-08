// Preloader.swift
// Modified 2026-05-10 for react-native-audio-player: add `evictWarmItem(forURL:)` so the
// queued player can take ownership of a warm `AVPlayerItem` on swap-in (B3 follow-up).
// Modified 2026-05-10 for react-native-audio-player: route preloaded `AVURLAsset` through
// `AudioCache.shared.makeCachingURL(from:)` and install a `CachingResourceLoaderDelegate`
// when the cache is enabled, so warmed bytes are written into the on-disk cache and a
// subsequent playback swap-in serves from disk (C1 follow-up).
//
// Implements the iOS side of Section 4.B3 (Preloading API).
//
// Strategy: for each upcoming track requested via `preloadNext(count:)`, we
// create an `AVURLAsset` + `AVPlayerItem` pair, ask the asset to asynchronously
// load `playable` and `duration`, and observe `loadedTimeRanges` on the
// player item to drive `PreloadProgress` events. We keep the warmed items
// alive in a dictionary keyed by track URL so a future swap-in (e.g. a real
// queue advance) can adopt the warm item instead of creating a cold one.
//
// Cancellation drops references and calls `AVAsset.cancelLoading()` to halt
// in-flight network requests; bytes already buffered are intentionally
// retained on the asset cache the system manages.
//
// Cellular gating: we consult `NWPathMonitor.currentPath.isExpensive` and, if
// `cellularPreload == false`, skip the fetch and emit `PreloadFailed` with
// reason `cellular-blocked`.
//
// NOTE: this is a *hint* layer — it does not modify the active player or the
// queue. Some content (HLS with rotating tokens, expired pre-signed URLs)
// will not benefit and may fail later at playback time.

import Foundation
import AVFoundation
import Network

@objc public class Preloader: NSObject {
    public typealias EventEmitter = (_ event: String, _ body: [String: Any]) -> Void

    /// Per-track preload bookkeeping.
    private final class Slot {
        let trackIndex: Int
        let url: URL
        let asset: AVURLAsset
        let item: AVPlayerItem
        var observation: NSKeyValueObservation?
        var lastEmittedAt: TimeInterval = 0
        var completed: Bool = false
        // C1 follow-up: when the cache is enabled the asset is built
        // against a custom-scheme URL and a `CachingResourceLoaderDelegate`
        // services its byte-range requests. The asset owns the delegate;
        // the slot keeps a reference so `tearDown` can stop its download.
        var loaderDelegate: CachingResourceLoaderDelegate?

        init(trackIndex: Int, url: URL, asset: AVURLAsset, item: AVPlayerItem) {
            self.trackIndex = trackIndex
            self.url = url
            self.asset = asset
            self.item = item
        }
    }

    // Keyed by trackIndex so repeated `preloadNext` calls dedupe.
    private var slots: [Int: Slot] = [:]
    private let queue = DispatchQueue(label: "com.anojht.audioplayer.preload")
    private let pathMonitor: NWPathMonitor
    private var cachedPath: NWPath?

    // ~10Hz debounce for PreloadProgress.
    private let progressMinIntervalSec: TimeInterval = 0.1

    @objc public var emitter: EventEmitter?
    @objc public var cellularPreload: Bool = false

    @objc public override init() {
        self.pathMonitor = NWPathMonitor()
        super.init()
        pathMonitor.pathUpdateHandler = { [weak self] path in
            self?.cachedPath = path
        }
        pathMonitor.start(queue: queue)
    }

    deinit {
        pathMonitor.cancel()
        cancelAllInternal()
    }

    /// Returns the warmed `AVPlayerItem` for a given URL, if any. Used by
    /// `PreloadSwapInController` to hand the warm item to the underlying
    /// `AVPlayer` on queue advance instead of letting SwiftAudioEx create a
    /// cold one.
    @objc public func warmItem(forURL url: URL) -> AVPlayerItem? {
        return slots.values.first(where: { $0.url == url })?.item
    }

    /// Drop the warm slot for a URL after the queued player has adopted the
    /// `AVPlayerItem`. Once the AVPlayer owns the item, the preloader has
    /// no further reason to keep a reference and holding one would leak.
    /// Note: this does NOT call `cancelLoading` on the asset because the
    /// AVPlayer is now actively using it.
    @objc public func evictWarmItem(forURL url: URL) {
        guard let slot = slots.values.first(where: { $0.url == url }) else { return }
        slot.observation?.invalidate()
        slot.observation = nil
        slots.removeValue(forKey: slot.trackIndex)
    }

    /// Begin preloading `tracks` (each entry: queue index, resolved URL and
    /// the track). Idempotent per (trackIndex, URL).
    func preload(tracks: [(index: Int, url: URL, track: Track)]) {
        for entry in tracks {
            preloadOne(trackIndex: entry.index, url: entry.url, track: entry.track)
        }
    }

    /// Reports a track that is not preloaded with the payload Android uses
    /// for a track it has nothing to preload for.
    func reportNotPreloaded(trackIndex: Int, error: String) {
        emit(event: "preload-failed", body: [
            "trackIndex": trackIndex,
            "reason": "unknown",
            "error": error
        ])
    }

    private func preloadOne(trackIndex: Int, url: URL, track: Track) {
        // Idempotency: if we already have a slot for this track index pointing
        // at the same URL, keep it. If the URL differs (track replaced), tear
        // down the old slot first.
        if let existing = slots[trackIndex] {
            if existing.url == url {
                return
            }
            tearDown(slot: existing)
        }

        // Cellular gating.
        if isMeteredAndBlocked() {
            emit(event: "preload-failed", body: [
                "trackIndex": trackIndex,
                "reason": "cellular-blocked"
            ])
            return
        }

        // Local file URLs need no warm-up; we report immediate completion.
        if url.isFileURL {
            emit(event: "preload-completed", body: ["trackIndex": trackIndex])
            return
        }

        // Adaptive-streaming manifests are never preloaded — fronting one
        // with the byte-range cache makes it fail to load. `preloadNext`
        // already filters these out using the app-declared track type
        // (the stronger signal, since it catches extensionless and
        // redirecting endpoints); this is a second line of defence for
        // any other caller, using what can be told from the URL alone.
        if AudioCache.isStreamingManifestURL(url) {
            reportNotPreloaded(trackIndex: trackIndex, error: "HLS and DASH streams are not preloaded")
            return
        }

        // C1 follow-up: if the cache is enabled and this URL is not an
        // HLS/DASH manifest, build the asset against the custom-scheme
        // cache URL and install a `CachingResourceLoaderDelegate`. The
        // delegate writes warmed bytes to disk so the same URL re-played
        // later hits the cache. When the cache is disabled,
        // `makeCachingURL(from:)` returns nil and we fall back to a
        // plain `AVURLAsset(url:)`. Either way the track's headers and
        // user agent go with every request, as they do when it plays.
        let options = track.getAssetOptions()
        let asset: AVURLAsset
        var loaderDelegate: CachingResourceLoaderDelegate?
        if let cachingURL = AudioCache.shared.makeCachingURL(from: url) {
            asset = AVURLAsset(url: cachingURL, options: options)
            // Same key as `CachePlaybackController` uses for playback, so
            // bytes warmed here are found again when the track plays. With
            // a `cacheKeyTransform` the key is not the URL.
            let key = track.cacheKey ?? url.absoluteString
            let delegate = CachingResourceLoaderDelegate(
                cacheKey: key,
                upstreamURL: url,
                cache: AudioCache.shared,
                httpHeaders: track.headers?.compactMapValues { $0 as? String } ?? [:],
                userAgent: track.userAgent
            )
            // Owned by the asset, so a warm item adopted by the player
            // keeps its delegate after the slot is evicted.
            delegate.attach(
                to: asset,
                queue: DispatchQueue(label: "com.rnap.audiocache.preloader.\(AudioCache.hash(key))")
            )
            loaderDelegate = delegate
        } else {
            asset = AVURLAsset(url: url, options: options)
        }
        let item = AVPlayerItem(asset: asset)
        let slot = Slot(trackIndex: trackIndex, url: url, asset: asset, item: item)
        slot.loaderDelegate = loaderDelegate

        // Drive PreloadProgress from loadedTimeRanges.
        slot.observation = item.observe(\.loadedTimeRanges, options: [.new]) { [weak self, weak slot] observed, _ in
            guard let self = self, let slot = slot else { return }
            self.handleProgress(slot: slot, item: observed)
        }

        slots[trackIndex] = slot

        // Kick off async loading of `playable`. AVAsset will start prefetching
        // the moot bytes the player needs.
        asset.loadValuesAsynchronously(forKeys: ["playable"]) { [weak self, weak slot] in
            guard let self = self, let slot = slot else { return }
            var error: NSError?
            let status = asset.statusOfValue(forKey: "playable", error: &error)
            switch status {
            case .loaded:
                // Wait for buffer events to drive completion via handleProgress.
                break
            case .failed, .cancelled:
                self.emit(event: "preload-failed", body: [
                    "trackIndex": slot.trackIndex,
                    "reason": status == .cancelled ? "cancelled" : "network",
                    "error": error?.localizedDescription as Any
                ].compactMapValues { $0 is NSNull ? nil : $0 })
                self.tearDown(slot: slot)
            default:
                break
            }
        }
    }

    private func handleProgress(slot: Slot, item: AVPlayerItem) {
        guard !slot.completed else { return }

        let ranges = item.loadedTimeRanges.map { $0.timeRangeValue }
        let bufferedSec: Double = ranges.reduce(0) { acc, r in acc + CMTimeGetSeconds(r.duration) }
        let durationSec: Double = CMTimeGetSeconds(item.duration)
        let durationKnown = durationSec.isFinite && durationSec > 0

        // Coarse "bytes" approximation: we don't have direct byte counters,
        // so use buffered seconds * 16 KB as a stand-in. The JS layer treats
        // this as opaque progress; the units are documented as "bytesLoaded /
        // bytesTotal" but downstream consumers should use these for relative
        // progress, not absolute file sizes. Per-platform native code may be
        // refined later.
        let bytesPerSecondGuess: Double = 16 * 1024
        let bytesLoaded = Int(bufferedSec * bytesPerSecondGuess)

        var body: [String: Any] = [
            "trackIndex": slot.trackIndex,
            "bytesLoaded": bytesLoaded
        ]
        if durationKnown {
            body["bytesTotal"] = Int(durationSec * bytesPerSecondGuess)
        }

        let now = Date().timeIntervalSinceReferenceDate
        if now - slot.lastEmittedAt >= progressMinIntervalSec {
            slot.lastEmittedAt = now
            emit(event: "preload-progress", body: body)
        }

        // Treat "we've buffered the whole asset" as completion.
        if durationKnown && bufferedSec >= durationSec - 0.25 {
            slot.completed = true
            emit(event: "preload-completed", body: ["trackIndex": slot.trackIndex])
            // Keep the slot alive so the item can be swapped in; cancellation
            // happens via cancelAll().
            slot.observation?.invalidate()
            slot.observation = nil
        }
    }

    /// Cancel all in-flight preloads. Already-buffered data is retained.
    @objc public func cancelAll() {
        cancelAllInternal()
    }

    private func cancelAllInternal() {
        for (_, slot) in slots {
            tearDown(slot: slot)
            if !slot.completed {
                emit(event: "preload-failed", body: [
                    "trackIndex": slot.trackIndex,
                    "reason": "cancelled"
                ])
            }
        }
        slots.removeAll()
    }

    private func tearDown(slot: Slot) {
        slot.observation?.invalidate()
        slot.observation = nil
        slot.asset.cancelLoading()
        // `cancelLoading()` only stops AVFoundation's own key loading; the
        // cache delegate's upstream download is separate and would
        // otherwise keep running to the end of the file.
        slot.loaderDelegate?.cancel()
        slots.removeValue(forKey: slot.trackIndex)
    }

    private func isMeteredAndBlocked() -> Bool {
        if cellularPreload { return false }
        // If we haven't seen a path update yet, fall back to AVURLAsset
        // semantics — let it fly. Most code paths will have a path almost
        // immediately.
        guard let path = cachedPath else { return false }
        return path.isExpensive
    }

    private func emit(event: String, body: [String: Any]) {
        emitter?(event, body)
    }
}
