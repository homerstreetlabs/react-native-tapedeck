// AudioCache.swift
// Disk-backed LRU cache for audio assets, fronting AVAssetResourceLoaderDelegate.
//
// See docs/design/audio-cache.md for the full design. Storage layout under
// `Library/Caches/RNAudioPlayer/audio/`:
//
//   manifest.json            // sidecar ledger { key -> { size, mtime, contentType } }
//   <hash-of-key>.bin        // one file per cached entry
//   <uuid>.part              // a download in progress; moved to .bin once
//                            // it delivered exactly its Content-Length
//
// Notes:
//   - HLS / DASH URLs (.m3u8 / .mpd) are NOT cached in v1 (see design doc).
//   - Only complete downloads are cached: a 2xx response whose body matched
//     its Content-Length. Responses without a Content-Length (live streams,
//     chunked transfer) and playlist / manifest MIME types are never cached.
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
        /// UTI of the stored bytes, when the response declared a known
        /// audiovisual type. Optional so manifests written before it
        /// existed still decode.
        var contentType: String?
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
        prefetch(url: urlString, cacheKey: nil, completion: completion)
    }

    /// Downloads `urlString` into the cache under `cacheKey` (the URL
    /// itself when nil). The two differ when the app configured a
    /// `cacheKeyTransform`: the key is then stable across signed-URL
    /// rotation, but it is usually not a fetchable URL (e.g. the
    /// transform strips the auth token), so the network request must
    /// use the real URL.
    @objc public func prefetch(url urlString: String, cacheKey: String?, completion: @escaping (Error?) -> Void) {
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
        let key = (cacheKey?.isEmpty == false ? cacheKey : nil) ?? urlString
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
            // Before configure() in this launch, clear the default
            // directory, which holds files from earlier launches.
            let dir = self.directory ?? AudioCache.defaultDirectory()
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

    internal func commit(key: String, fileSize: Int64, contentType: String? = nil) {
        queue.sync {
            self.manifest[key] = Entry(size: fileSize, mtime: Date().timeIntervalSince1970, contentType: contentType)
            self.saveManifest()
            self.evictIfNeeded()
        }
    }

    /// The UTI recorded for a committed entry, if any.
    internal func contentType(forKey key: String) -> String? {
        return queue.sync { self.manifest[key]?.contentType }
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
            // Staging files left behind by a download that never finished
            // (app killed mid-write). Recent ones may belong to a download
            // that is still running, so only stale ones are removed.
            let staleBefore = Date().addingTimeInterval(-Self.stalePartFileAge)
            for name in entries where name.hasSuffix(".part") {
                let url = dir.appendingPathComponent(name)
                let modified = (try? fm.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date
                if let modified = modified, modified < staleBefore {
                    try? fm.removeItem(at: url)
                }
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
        // A data task rather than a download task, so the response can be
        // checked before the body is fetched: a download task only reports
        // once the whole body has arrived, which for a live stream is never.
        let partURL = destination.deletingLastPathComponent()
            .appendingPathComponent("\(UUID().uuidString).part")
        PrefetchDownload(url: url, partURL: partURL) { result in
            switch result {
            case .failure(let error):
                completion(error)
            case .success(let download):
                do {
                    try? FileManager.default.removeItem(at: destination)
                    try FileManager.default.moveItem(at: partURL, to: destination)
                    self.commit(key: key, fileSize: download.size, contentType: download.contentType)
                    completion(nil)
                } catch {
                    try? FileManager.default.removeItem(at: partURL)
                    completion(error)
                }
            }
        }.start()
    }

    // MARK: - Utilities

    static func defaultDirectory() -> URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        // The folder keeps the library's earlier name so an upgrade finds
        // the audio it already cached.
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

    // MARK: - Response validation

    static let errorDomain = "AudioCache"
    /// The response is a playlist / manifest, or has no Content-Length
    /// (a live stream): it can't be cached or served from the cache.
    static let unsupportedResponseErrorCode = -10
    /// The body ended before its declared Content-Length.
    static let incompleteDownloadErrorCode = -11

    /// `.part` files older than this are treated as abandoned.
    static let stalePartFileAge: TimeInterval = 60 * 60

    /// Playlist / manifest MIME types. A response with one of these is
    /// never audio bytes that could be cached.
    static let streamingManifestMIMETypes: Set<String> = [
        "application/vnd.apple.mpegurl",
        "application/x-mpegurl",
        "audio/mpegurl",
        "audio/x-mpegurl",
        "application/dash+xml",
        "application/vnd.ms-sstr+xml",
    ]

    static func error(code: Int, message: String) -> NSError {
        return NSError(domain: errorDomain, code: code, userInfo: [NSLocalizedDescriptionKey: message])
    }

    /// Checks an upstream response before any of its body is used.
    ///
    /// Returns nil when the body can be cached. Otherwise an error whose
    /// code is the HTTP status for a non-2xx response, or
    /// `unsupportedResponseErrorCode` for a playlist / manifest or a
    /// response without a Content-Length. The second kind is still
    /// playable by AVFoundation directly, just not through the cache —
    /// the app can avoid the round trip by declaring the track's `type`
    /// (`hls` / `dash`) or `isLiveStream: true`.
    static func validate(response: URLResponse) -> NSError? {
        let url = response.url?.absoluteString ?? "the response"
        if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            return error(code: http.statusCode, message: "HTTP \(http.statusCode) for \(url)")
        }
        if let mime = response.mimeType?.lowercased(), streamingManifestMIMETypes.contains(mime) {
            return error(
                code: unsupportedResponseErrorCode,
                message: "\(url) is a streaming playlist (\(mime)) and can't be cached. Declare the track's type as hls or dash to play it without the cache."
            )
        }
        // A redirect can end at a playlist served with a generic MIME type.
        if let finalURL = response.url, isStreamingManifestURL(finalURL) {
            return error(
                code: unsupportedResponseErrorCode,
                message: "\(url) is a streaming playlist and can't be cached. Declare the track's type as hls or dash to play it without the cache."
            )
        }
        if response.expectedContentLength <= 0 {
            return error(
                code: unsupportedResponseErrorCode,
                message: "\(url) has no Content-Length (a live stream or chunked response) and can't be cached. Mark live streams with isLiveStream: true."
            )
        }
        return nil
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

/// One prefetch download, staged into `partURL`.
///
/// Succeeds only for a 2xx response whose body matched its Content-Length.
/// The response is checked with `AudioCache.validate(response:)` as soon as
/// it arrives, so a live stream (no Content-Length), a playlist or an error
/// status is cancelled before its body is downloaded. On failure the
/// staging file is removed.
private final class PrefetchDownload: NSObject, URLSessionDataDelegate {
    struct Completed {
        let size: Int64
        let contentType: String?
    }

    private let url: URL
    private let partURL: URL
    private let completion: (Result<Completed, Error>) -> Void
    private var handle: FileHandle?
    private var expectedLength: Int64 = -1
    private var bytesWritten: Int64 = 0
    private var contentType: String?
    private var failure: Error?

    init(url: URL, partURL: URL, completion: @escaping (Result<Completed, Error>) -> Void) {
        self.url = url
        self.partURL = partURL
        self.completion = completion
        super.init()
    }

    func start() {
        guard FileManager.default.createFile(atPath: partURL.path, contents: nil),
              let handle = try? FileHandle(forWritingTo: partURL) else {
            completion(.failure(AudioCache.error(code: -3, message: "Could not create a staging file for \(url.absoluteString)")))
            return
        }
        self.handle = handle
        // The session retains this delegate until it is invalidated;
        // `finishTasksAndInvalidate` lets the one task run and then
        // releases it, so nothing outlives the download.
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        // The byte count is compared with Content-Length, which only holds
        // for an unencoded body.
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        session.dataTask(with: request).resume()
        session.finishTasksAndInvalidate()
    }

    func urlSession(_ session: URLSession,
                    dataTask: URLSessionDataTask,
                    didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let error = AudioCache.validate(response: response) {
            failure = error
            completionHandler(.cancel)
            return
        }
        expectedLength = response.expectedContentLength
        contentType = CachingResourceLoaderDelegate.uti(forMIMEType: response.mimeType)
            ?? CachingResourceLoaderDelegate.uti(forPathExtension: url.pathExtension)
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard failure == nil else { return }
        do {
            try handle?.write(contentsOf: data)
            bytesWritten += Int64(data.count)
        } catch {
            failure = error
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        try? handle?.close()
        handle = nil
        var outcome = failure ?? error
        if outcome == nil, !(expectedLength > 0 && bytesWritten == expectedLength) {
            outcome = AudioCache.error(
                code: AudioCache.incompleteDownloadErrorCode,
                message: "The download of \(url.absoluteString) ended after \(bytesWritten) of \(expectedLength) bytes"
            )
        }
        if let outcome = outcome {
            try? FileManager.default.removeItem(at: partURL)
            completion(.failure(outcome))
        } else {
            completion(.success(Completed(size: bytesWritten, contentType: contentType)))
        }
    }
}
