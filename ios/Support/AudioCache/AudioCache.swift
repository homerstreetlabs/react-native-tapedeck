// AudioCache.swift
// Disk-backed LRU cache for audio assets, fronting AVAssetResourceLoaderDelegate.
//
// See docs/design/audio-cache.md for the full design. Storage layout under
// `Library/Caches/RNAudioPlayer/audio/`:
//
//   manifest.json            // sidecar ledger { key -> { size, mtime } }
//   <hash-of-key>.bin        // one file per cached entry
//
// Notes:
//   - HLS / DASH URLs (.m3u8 / .mpd) are NOT cached in v1 (see design doc).
//   - The manifest is the source of truth for `bytesUsed` / `itemCount`. On
//     launch we reconcile against the directory (orphan files are deleted;
//     manifest entries with no file are dropped).
//   - We use SHA-256 over the cache key to derive the on-disk filename, so
//     keys with `/` or other path-unfriendly characters don't break things.

import Foundation
import AVFoundation
import CryptoKit

@objc public final class AudioCache: NSObject {

    // MARK: - Singleton

    @objc public static let shared = AudioCache()

    // MARK: - Configuration

    private let queue = DispatchQueue(label: "com.rnap.audiocache", qos: .utility)

    private var maxBytes: Int64 = 0
    private var maxItems: Int = 0          // 0 = unlimited
    private var directory: URL?
    private var enabled: Bool { maxBytes > 0 }

    // MARK: - In-memory state

    private struct Entry: Codable {
        var size: Int64
        var mtime: TimeInterval
    }

    private var manifest: [String: Entry] = [:]
    private var hits: Int = 0
    private var misses: Int = 0

    private var hasLoggedHLSWarning = false

    // MARK: - Lifecycle

    private override init() {
        super.init()
    }

    @objc public func configure(maxBytes: NSNumber?,
                                maxItems: NSNumber?,
                                directory: NSString?) {
        queue.sync {
            if let maxBytes = maxBytes {
                self.maxBytes = maxBytes.int64Value
            } else {
                self.maxBytes = 0
            }
            self.maxItems = maxItems?.intValue ?? 0
            if let dir = directory as String?, !dir.isEmpty {
                self.directory = URL(fileURLWithPath: dir, isDirectory: true)
            } else {
                self.directory = AudioCache.defaultDirectory()
            }
            self.bootstrapDirectory()
            self.loadManifest()
            self.reconcile()
            self.evictIfNeeded()
        }
    }

    /// Disable caching entirely. Counters are reset; on-disk files are left
    /// alone. Use `clear()` to wipe disk.
    @objc public func disable() {
        queue.sync {
            self.maxBytes = 0
            self.maxItems = 0
            self.manifest = [:]
            self.hits = 0
            self.misses = 0
        }
    }

    // MARK: - Public API

    @objc public func prefetch(url urlString: String, completion: @escaping (Error?) -> Void) {
        guard enabled else { completion(nil); return }
        guard let url = URL(string: urlString) else {
            completion(NSError(domain: "AudioCache", code: -1, userInfo: [NSLocalizedDescriptionKey: "invalid URL"]))
            return
        }
        if Self.isStreamingManifestURL(url) {
            warnHLSOnce()
            completion(nil)
            return
        }
        let key = urlString
        queue.async {
            // If we already have it, count as a hit and bail.
            if self.manifest[key] != nil, self.fileExists(forKey: key) {
                self.touch(key: key)
                self.hits += 1
                completion(nil)
                return
            }
            self.misses += 1
            self.download(key: key, url: url, completion: completion)
        }
    }

    @objc public func evict(url urlString: String) {
        queue.sync {
            self.removeEntry(forKey: urlString)
            self.saveManifest()
        }
    }

    @objc public func clear() {
        queue.sync {
            guard let dir = self.directory else { return }
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            self.manifest = [:]
            self.hits = 0
            self.misses = 0
            self.saveManifest()
        }
    }

    @objc public func stats() -> [String: NSNumber] {
        return queue.sync {
            let bytes = self.manifest.values.reduce(Int64(0)) { $0 + $1.size }
            return [
                "bytesUsed": NSNumber(value: bytes),
                "itemCount": NSNumber(value: self.manifest.count),
                "hits": NSNumber(value: self.hits),
                "misses": NSNumber(value: self.misses),
            ]
        }
    }

    // MARK: - Resource loader integration

    /// Returns a custom-scheme URL that AVAsset should be loaded with so our
    /// resource-loader delegate is consulted. Caller must keep the delegate
    /// alive for the lifetime of the asset.
    @objc public func makeCachingURL(from original: URL) -> URL? {
        guard enabled, !Self.isStreamingManifestURL(original) else { return nil }
        var components = URLComponents(url: original, resolvingAgainstBaseURL: false)
        components?.scheme = "rnapcache+\(original.scheme ?? "https")"
        return components?.url
    }

    /// Strip the `rnapcache+` prefix off a custom-scheme URL to get the real
    /// upstream URL for network fetches.
    fileprivate func unwrap(url: URL) -> URL? {
        guard let scheme = url.scheme,
              scheme.hasPrefix("rnapcache+") else { return nil }
        var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        components?.scheme = String(scheme.dropFirst("rnapcache+".count))
        return components?.url
    }

    // MARK: - Stats helpers (called from delegate)

    internal func recordHit(forKey key: String) {
        queue.async {
            self.hits += 1
            self.touch(key: key)
        }
    }

    internal func recordMiss() {
        queue.async { self.misses += 1 }
    }

    // MARK: - Internal storage

    internal func fileExists(forKey key: String) -> Bool {
        guard let url = fileURL(forKey: key) else { return false }
        return FileManager.default.fileExists(atPath: url.path)
    }

    internal func fileURL(forKey key: String) -> URL? {
        guard let dir = directory else { return nil }
        return dir.appendingPathComponent(Self.hash(key) + ".bin")
    }

    private func touch(key: String) {
        if var entry = manifest[key] {
            entry.mtime = Date().timeIntervalSince1970
            manifest[key] = entry
            saveManifest()
        }
    }

    internal func commit(key: String, fileSize: Int64) {
        queue.sync {
            self.manifest[key] = Entry(size: fileSize, mtime: Date().timeIntervalSince1970)
            self.saveManifest()
            self.evictIfNeeded()
        }
    }

    private func removeEntry(forKey key: String) {
        if let url = fileURL(forKey: key) {
            try? FileManager.default.removeItem(at: url)
        }
        manifest.removeValue(forKey: key)
    }

    private func evictIfNeeded() {
        let totalBytes = manifest.values.reduce(Int64(0)) { $0 + $1.size }
        let overByMaxBytes = maxBytes > 0 && totalBytes > maxBytes
        let overByMaxItems = maxItems > 0 && manifest.count > maxItems
        guard overByMaxBytes || overByMaxItems else { return }

        let sorted = manifest.sorted { $0.value.mtime < $1.value.mtime }
        var bytes = totalBytes
        var count = manifest.count
        for (key, entry) in sorted {
            if (maxBytes <= 0 || bytes <= maxBytes) && (maxItems <= 0 || count <= maxItems) {
                break
            }
            removeEntry(forKey: key)
            bytes -= entry.size
            count -= 1
        }
        saveManifest()
    }

    // MARK: - Manifest persistence

    private func bootstrapDirectory() {
        guard let dir = directory else { return }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    private var manifestURL: URL? {
        directory?.appendingPathComponent("manifest.json")
    }

    private func loadManifest() {
        guard let url = manifestURL,
              let data = try? Data(contentsOf: url) else {
            manifest = [:]
            return
        }
        if let decoded = try? JSONDecoder().decode([String: Entry].self, from: data) {
            manifest = decoded
        } else {
            // Corrupt manifest — back it up and start fresh (see design doc § failure modes).
            let backup = url.deletingPathExtension().appendingPathExtension("json.bak")
            try? FileManager.default.removeItem(at: backup)
            try? FileManager.default.moveItem(at: url, to: backup)
            manifest = [:]
        }
    }

    private func saveManifest() {
        guard let url = manifestURL else { return }
        do {
            let data = try JSONEncoder().encode(manifest)
            try data.write(to: url, options: .atomic)
        } catch {
            // Best-effort. If the write fails we'll just rebuild on next launch.
        }
    }

    /// Reconcile manifest with on-disk reality: drop entries whose file is
    /// missing; remove orphan files with no manifest entry.
    private func reconcile() {
        guard let dir = directory else { return }
        let fm = FileManager.default
        for (key, _) in manifest {
            if let url = fileURL(forKey: key), !fm.fileExists(atPath: url.path) {
                manifest.removeValue(forKey: key)
            }
        }
        let knownFilenames = Set(manifest.keys.compactMap { Self.hash($0) + ".bin" })
        if let entries = try? fm.contentsOfDirectory(atPath: dir.path) {
            for name in entries where name.hasSuffix(".bin") && !knownFilenames.contains(name) {
                try? fm.removeItem(at: dir.appendingPathComponent(name))
            }
        }
        saveManifest()
    }

    // MARK: - Network download (used by prefetch)

    private func download(key: String, url: URL, completion: @escaping (Error?) -> Void) {
        guard let destination = fileURL(forKey: key) else {
            completion(NSError(domain: "AudioCache", code: -2))
            return
        }
        let task = URLSession.shared.downloadTask(with: url) { tempURL, _, error in
            if let error = error {
                completion(error)
                return
            }
            guard let tempURL = tempURL else {
                completion(NSError(domain: "AudioCache", code: -3))
                return
            }
            do {
                try? FileManager.default.removeItem(at: destination)
                try FileManager.default.moveItem(at: tempURL, to: destination)
                let attrs = try FileManager.default.attributesOfItem(atPath: destination.path)
                let size = (attrs[.size] as? NSNumber)?.int64Value ?? 0
                self.commit(key: key, fileSize: size)
                completion(nil)
            } catch {
                completion(error)
            }
        }
        task.resume()
    }

    // MARK: - Utilities

    static func defaultDirectory() -> URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        return caches.appendingPathComponent("RNAudioPlayer/audio", isDirectory: true)
    }

    /// True for adaptive-streaming manifests, which must never be routed
    /// through the byte-range cache.
    ///
    /// `AVAssetResourceLoaderDelegate` fronting requires a finite
    /// `Content-Length` so ranges can be served from disk. A manifest
    /// has no meaningful length and fans out into many segment URLs, so
    /// a cache-fronted HLS/DASH item fails to load outright
    /// (`source / resource unavailable`).
    ///
    /// Matches on `url.path`, which excludes the query — so a signed
    /// `master.m3u8?token=…` is still detected. `.m3u` is included
    /// because some servers use the older extension for HLS playlists.
    /// This is a *heuristic*: extensionless or redirect-based manifests
    /// can't be spotted from the URL alone, so callers that know the
    /// track's declared type should prefer that signal — see
    /// `isStreamingManifest(url:trackType:)`.
    static func isStreamingManifestURL(_ url: URL) -> Bool {
        let path = url.path.lowercased()
        return path.hasSuffix(".m3u8") || path.hasSuffix(".m3u") || path.hasSuffix(".mpd")
    }

    /// Authoritative adaptive-streaming check.
    ///
    /// Prefers the track's declared `type` (`hls` / `dash` /
    /// `smoothstreaming`), which the app states explicitly and which is
    /// correct even when the URL carries no recognisable extension —
    /// the case URL sniffing alone gets wrong. Falls back to the URL
    /// heuristic when no type was declared.
    static func isStreamingManifest(url: URL, trackType: String?) -> Bool {
        if let t = trackType?.lowercased(),
           t == "hls" || t == "dash" || t == "smoothstreaming" {
            return true
        }
        return isStreamingManifestURL(url)
    }

    static func hash(_ s: String) -> String {
        let digest = SHA256.hash(data: Data(s.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private func warnHLSOnce() {
        guard !hasLoggedHLSWarning else { return }
        hasLoggedHLSWarning = true
        NSLog("[AudioCache] HLS / DASH URLs bypass the cache in v1. See docs/design/audio-cache.md.")
    }
}
