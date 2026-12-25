// CachingResourceLoaderDelegate.swift
// AVAssetResourceLoaderDelegate that serves byte-range requests from the
// disk cache when possible and falls through to URLSession on miss.
//
// AVPlayer is finicky with the resource loader: every request it issues
// must eventually be finished, either with `finishLoading()` once its
// range has been delivered or with `finishLoading(with:)`. A request that
// is never finished stalls the item without an error. Treat this code as
// load-bearing under review.
//
// Model:
//  - One sequential upstream download of the whole resource (no range
//    requests). Bytes are staged into a `.part` file next to the cache
//    entry and served to AVPlayer from there, so memory stays bounded
//    regardless of the asset's size. If the staging file cannot be
//    written (disk full), staging falls back to memory and the entry is
//    not cached.
//  - Each loading request is finished as soon as its own range has been
//    delivered, not when the whole download completes.
//  - The download is committed to the cache only when it delivered
//    exactly the advertised `Content-Length`. A response without a
//    `Content-Length` (live streams, chunked transfer) cannot be verified
//    as complete and is never cached.
//  - Non-2xx responses, playlists / manifests and responses without a
//    length are never handed to AVFoundation as audio. Non-2xx and
//    transport errors fail the pending requests. Manifests and
//    length-less responses go to `onUnsupportedResponse` when it is set,
//    so the owner can play the item uncached; otherwise they fail with a
//    descriptive error.
//  - A download that stops part-way does not fail its requests, because
//    AVPlayer then ends the track early or drops audio it has buffered.
//    The staged bytes stay available, requests for later ones stay
//    pending, and `hasStoppedDelivering(for:)` tells the owner to play
//    the item uncached.
//  - All state is confined to `processingQueue`, which is also the
//    URLSession's delegate queue. `download` has its own lock.

import Foundation
import AVFoundation
import UniformTypeIdentifiers

final class CachingResourceLoaderDelegate: NSObject, AVAssetResourceLoaderDelegate, URLSessionDataDelegate {

    private let cacheKey: String
    let upstreamURL: URL
    private let httpHeaders: [String: String]
    private let userAgent: String?
    private weak var cache: AudioCache?
    /// A delegate serves one playback or preload, which counts as one
    /// cache hit or miss however many byte ranges it reads.
    private var lookupRecorded = false

    /// Called on the main queue, at most once, when the upstream response
    /// is a playlist / manifest or has no `Content-Length`. The resource
    /// cannot be served through this delegate; the owner can replace the
    /// item with an uncached one. Pending requests are failed right after
    /// the call returns. Set it before the asset starts loading.
    var onUnsupportedResponse: (() -> Void)?

    private let processingQueue = DispatchQueue(label: "com.rnap.audiocache.loader", qos: .userInitiated)
    private var pendingRequests: [AVAssetResourceLoadingRequest] = []

    private var session: URLSession?
    private var dataTask: URLSessionDataTask?
    private var responseInfoLoaded = false
    private var contentLength: Int64 = -1
    private var contentTypeUTI: String?

    /// Set once the delegate has been cancelled (owner torn down) or the
    /// upstream turned out to be something this delegate cannot serve.
    /// Later requests fail immediately with it instead of restarting the
    /// download.
    private var terminalError: Error?

    // Staging for the current upstream fetch, before the final atomic move
    // into the cache file. `memoryBuffer` is non-nil only when staging to
    // disk is unavailable.
    private var tempFileURL: URL?
    private var writeHandle: FileHandle?
    private var readHandle: FileHandle?
    private var memoryBuffer: Data?
    private var bytesStaged: Int64 = 0

    private enum Download {
        case none
        case receiving(lastBytesAt: Date)
        /// Stopped after the response arrived but before the last byte.
        case stopped
    }

    private var _download = Download.none
    private let downloadLock = NSLock()
    private var download: Download {
        get {
            downloadLock.lock()
            defer { downloadLock.unlock() }
            return _download
        }
        set {
            downloadLock.lock()
            defer { downloadLock.unlock() }
            _download = newValue
        }
    }

    /// Whether the download broke off part-way, or has been silent for
    /// `seconds` since its last bytes. False while the server has not
    /// answered yet. Safe to call from any thread.
    func hasStoppedDelivering(for seconds: TimeInterval) -> Bool {
        switch download {
        case .none: return false
        case .receiving(let lastBytesAt): return Date().timeIntervalSince(lastBytesAt) >= seconds
        case .stopped: return true
        }
    }

    private static let readChunkSize = 256 * 1024

    init(
        cacheKey: String,
        upstreamURL: URL,
        cache: AudioCache,
        httpHeaders: [String: String] = [:],
        userAgent: String? = nil
    ) {
        self.cacheKey = cacheKey
        self.upstreamURL = upstreamURL
        self.httpHeaders = httpHeaders
        self.userAgent = userAgent
        self.cache = cache
        super.init()
    }

    deinit {
        dataTask?.cancel()
        session?.invalidateAndCancel()
        try? writeHandle?.close()
        try? readHandle?.close()
        if let url = tempFileURL {
            try? FileManager.default.removeItem(at: url)
        }
    }

    // MARK: - Ownership

    /// Installs this delegate on `asset` and ties its lifetime to it.
    ///
    /// The resource loader holds its delegate weakly, so something has to
    /// keep the delegate alive for as long as the asset can issue
    /// requests (including after a warm preloaded item has been handed
    /// to the player). The asset retains a token that retains the
    /// delegate; when the asset goes away the token cancels any upstream
    /// download still running for it.
    func attach(to asset: AVURLAsset, queue: DispatchQueue) {
        asset.resourceLoader.setDelegate(self, queue: queue)
        objc_setAssociatedObject(
            asset,
            &CachingResourceLoaderDelegate.lifetimeTokenKey,
            LifetimeToken(delegate: self),
            .OBJC_ASSOCIATION_RETAIN_NONATOMIC
        )
    }

    private static var lifetimeTokenKey: UInt8 = 0

    private final class LifetimeToken: NSObject {
        let delegate: CachingResourceLoaderDelegate
        init(delegate: CachingResourceLoaderDelegate) {
            self.delegate = delegate
        }
        deinit {
            delegate.cancel()
        }
    }

    /// Cancels the upstream download, fails every pending request and
    /// releases the URLSession. Terminal: later requests fail immediately.
    /// Called when the owner (preloader slot, player item) is torn down.
    func cancel() {
        processingQueue.async {
            let error = NSError(domain: NSURLErrorDomain, code: NSURLErrorCancelled, userInfo: nil)
            if self.terminalError == nil {
                self.terminalError = error
            }
            self.failAll(with: error)
        }
    }

    // MARK: - AVAssetResourceLoaderDelegate

    public func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                               shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        processingQueue.async {
            self.handleNewRequest(loadingRequest)
        }
        return true
    }

    public func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                               didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        // Only forget the request. AVPlayer routinely cancels a request
        // and issues a new one from a later offset (seeks, buffer limits),
        // and this delegate's single sequential download is what serves
        // that next request; cancelling it here would restart the whole
        // download from byte 0. The download is stopped when the owner
        // goes away instead (see `attach(to:queue:)` and `cancel()`).
        processingQueue.async {
            self.pendingRequests.removeAll { $0 === loadingRequest }
        }
    }

    // MARK: - Per-request fulfilment

    private func handleNewRequest(_ request: AVAssetResourceLoadingRequest) {
        if let error = terminalError {
            request.finishLoading(with: error)
            return
        }
        // Step 1 — try to serve entirely from disk.
        if let cache = cache,
           cache.fileExists(forKey: cacheKey),
           let fileURL = cache.fileURL(forKey: cacheKey),
           serveFromDisk(request, fileURL: fileURL) {
            if !lookupRecorded {
                lookupRecorded = true
                cache.recordHit(forKey: cacheKey)
            }
            return
        }
        // Step 2 — start (or join) the upstream fetch. A finished fetch,
        // or one that failed before a response, leaves `dataTask` nil, so
        // this restarts it.
        if !lookupRecorded {
            lookupRecorded = true
            cache?.recordMiss()
        }
        pendingRequests.append(request)
        if case .stopped = download {
            processPendingRequests()
        } else if dataTask == nil {
            startUpstream()
        } else {
            processPendingRequests()
        }
    }

    /// Serves `request` from a committed cache file and finishes it.
    /// Returns false (leaving the request untouched) if the file can't be
    /// read, so the caller can fall through to the network.
    private func serveFromDisk(_ request: AVAssetResourceLoadingRequest, fileURL: URL) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: fileURL) else { return false }
        defer { try? handle.close() }
        let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path)
        let totalSize = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        guard totalSize > 0 else { return false }

        if let info = request.contentInformationRequest {
            // A UTI, not a MIME type. Use what was recorded when the entry
            // was committed; otherwise leave AVFoundation's default.
            if let uti = cache?.contentType(forKey: cacheKey) ?? Self.uti(forPathExtension: upstreamURL.pathExtension) {
                info.contentType = uti
            }
            info.contentLength = totalSize
            info.isByteRangeAccessSupported = true
        }
        if let dataRequest = request.dataRequest {
            let end = Self.requestedEnd(of: dataRequest, contentLength: totalSize) ?? totalSize
            var offset = dataRequest.currentOffset
            while offset < end {
                let count = Int(min(Int64(Self.readChunkSize), end - offset))
                let chunk: Data?
                do {
                    try handle.seek(toOffset: UInt64(offset))
                    chunk = try handle.read(upToCount: count)
                } catch {
                    chunk = nil
                }
                guard let data = chunk, !data.isEmpty else { break }
                dataRequest.respond(with: data)
                offset += Int64(data.count)
            }
        }
        request.finishLoading()
        return true
    }

    /// Delivers whatever staged bytes each pending request can use, and
    /// finishes every request whose content information and requested
    /// range are complete.
    private func processPendingRequests() {
        var stillPending: [AVAssetResourceLoadingRequest] = []
        for request in pendingRequests {
            if request.isCancelled || request.isFinished { continue }
            if let info = request.contentInformationRequest {
                guard responseInfoLoaded else {
                    stillPending.append(request)
                    continue
                }
                fillContentInfo(info)
            }
            if let dataRequest = request.dataRequest, !respondFromStaging(dataRequest) {
                stillPending.append(request)
                continue
            }
            request.finishLoading()
        }
        pendingRequests = stillPending
    }

    /// Sends the staged bytes `dataRequest` has not received yet, never
    /// past the end of its requested range. Returns true once the range
    /// has been delivered in full.
    private func respondFromStaging(_ dataRequest: AVAssetResourceLoadingDataRequest) -> Bool {
        let end = Self.requestedEnd(of: dataRequest, contentLength: contentLength)
        let limit = min(end ?? bytesStaged, bytesStaged)
        var offset = dataRequest.currentOffset
        while offset < limit {
            let count = Int(min(Int64(Self.readChunkSize), limit - offset))
            guard let data = readStaged(from: offset, count: count), !data.isEmpty else { break }
            dataRequest.respond(with: data)
            offset += Int64(data.count)
        }
        guard let end = end else { return false }
        return offset >= end
    }

    /// The exclusive end offset of a data request, clamped to the content
    /// length when known. Nil when the request runs to the end of a
    /// resource whose length is not known yet.
    private static func requestedEnd(of dataRequest: AVAssetResourceLoadingDataRequest, contentLength: Int64) -> Int64? {
        if dataRequest.requestsAllDataToEndOfResource {
            return contentLength > 0 ? contentLength : nil
        }
        let end = dataRequest.requestedOffset + Int64(dataRequest.requestedLength)
        return contentLength > 0 ? min(end, contentLength) : end
    }

    private func fillContentInfo(_ info: AVAssetResourceLoadingContentInformationRequest) {
        if let uti = contentTypeUTI {
            info.contentType = uti
        }
        info.contentLength = contentLength
        info.isByteRangeAccessSupported = true
    }

    /// Fails and drops every pending request, stops the upstream fetch
    /// and discards the staged bytes. A later request starts over unless
    /// `terminalError` is set.
    private func failAll(with error: Error) {
        let requests = pendingRequests
        pendingRequests.removeAll()
        for request in requests where !request.isFinished && !request.isCancelled {
            request.finishLoading(with: error)
        }
        stopUpstream()
        discardStaging()
    }

    // MARK: - Upstream fetch

    private func startUpstream() {
        discardStaging()

        let delegateQueue = OperationQueue()
        delegateQueue.underlyingQueue = processingQueue
        delegateQueue.maxConcurrentOperationCount = 1
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: delegateQueue)
        self.session = session

        var request = URLRequest(url: upstreamURL)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        for (field, value) in httpHeaders {
            request.setValue(value, forHTTPHeaderField: field)
        }
        if let userAgent = userAgent {
            request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        }
        // The byte count is checked against Content-Length before the
        // entry is committed, which only holds for an unencoded body.
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        // Always fetch the whole asset. Byte-range coalescing is a future
        // optimisation; AVPlayer copes with us serving from a buffered
        // prefix for typical audio files.
        let task = session.dataTask(with: request)
        self.dataTask = task

        if let cacheURL = cache?.fileURL(forKey: cacheKey) {
            // Unique name, so two delegates for the same key never write
            // into the same staging file.
            let tempURL = cacheURL.deletingLastPathComponent()
                .appendingPathComponent("\(UUID().uuidString).part")
            if FileManager.default.createFile(atPath: tempURL.path, contents: nil),
               let handle = try? FileHandle(forWritingTo: tempURL) {
                tempFileURL = tempURL
                writeHandle = handle
            }
        }
        if writeHandle == nil {
            memoryBuffer = Data()
        }

        task.resume()
    }

    private func stopUpstream() {
        dataTask?.cancel()
        dataTask = nil
        // The session retains its delegate until it is invalidated.
        session?.invalidateAndCancel()
        session = nil
    }

    // MARK: - Staging

    private func stage(_ data: Data) {
        if let handle = writeHandle {
            do {
                try handle.write(contentsOf: data)
                bytesStaged += Int64(data.count)
                return
            } catch {
                // Disk full or other write failure — keep serving this
                // playback from memory, but the entry will not be cached.
                moveStagingToMemory()
            }
        }
        memoryBuffer?.append(data)
        bytesStaged += Int64(data.count)
    }

    private func moveStagingToMemory() {
        try? writeHandle?.close()
        writeHandle = nil
        try? readHandle?.close()
        readHandle = nil
        var buffer = Data()
        if let url = tempFileURL, let onDisk = try? Data(contentsOf: url) {
            buffer = Data(onDisk.prefix(Int(bytesStaged)))
        }
        bytesStaged = Int64(buffer.count)
        if let url = tempFileURL {
            try? FileManager.default.removeItem(at: url)
        }
        tempFileURL = nil
        memoryBuffer = buffer
    }

    private func readStaged(from offset: Int64, count: Int) -> Data? {
        if let buffer = memoryBuffer {
            let start = Int(offset)
            let end = min(buffer.count, start + count)
            guard start < end else { return nil }
            return buffer.subdata(in: start..<end)
        }
        guard let url = tempFileURL else { return nil }
        if readHandle == nil {
            readHandle = try? FileHandle(forReadingFrom: url)
        }
        guard let handle = readHandle else { return nil }
        do {
            try handle.seek(toOffset: UInt64(offset))
            return try handle.read(upToCount: count)
        } catch {
            return nil
        }
    }

    /// Moves the staged file into the cache. Only called once the byte
    /// count has been checked against `Content-Length`.
    private func commitStaging() {
        try? readHandle?.close()
        readHandle = nil
        guard let tempURL = tempFileURL,
              let cache = cache,
              let dest = cache.fileURL(forKey: cacheKey) else { return }
        try? FileManager.default.removeItem(at: dest)
        do {
            try FileManager.default.moveItem(at: tempURL, to: dest)
            tempFileURL = nil
            cache.commit(key: cacheKey, fileSize: bytesStaged, contentType: contentTypeUTI)
        } catch {
            // Best-effort; `discardStaging()` removes the temp file.
        }
    }

    private func discardStaging() {
        try? writeHandle?.close()
        writeHandle = nil
        try? readHandle?.close()
        readHandle = nil
        if let url = tempFileURL {
            try? FileManager.default.removeItem(at: url)
        }
        tempFileURL = nil
        memoryBuffer = nil
        bytesStaged = 0
        responseInfoLoaded = false
        contentLength = -1
        contentTypeUTI = nil
        download = .none
    }

    // MARK: - URLSessionDataDelegate (runs on processingQueue)

    public func urlSession(_ session: URLSession,
                           dataTask: URLSessionDataTask,
                           didReceive response: URLResponse,
                           completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard dataTask === self.dataTask else {
            completionHandler(.cancel)
            return
        }
        if let error = AudioCache.validate(response: response) {
            completionHandler(.cancel)
            if error.code == AudioCache.unsupportedResponseErrorCode {
                handleUnsupportedResponse(error)
            } else {
                failAll(with: error)
            }
            return
        }
        contentLength = response.expectedContentLength
        contentTypeUTI = Self.uti(forMIMEType: response.mimeType)
            ?? Self.uti(forPathExtension: upstreamURL.pathExtension)
        responseInfoLoaded = true
        download = .receiving(lastBytesAt: Date())
        completionHandler(.allow)
        processPendingRequests()
    }

    public func urlSession(_ session: URLSession,
                           dataTask: URLSessionDataTask,
                           didReceive data: Data) {
        guard dataTask === self.dataTask else { return }
        stage(data)
        download = .receiving(lastBytesAt: Date())
        processPendingRequests()
    }

    public func urlSession(_ session: URLSession,
                           task: URLSessionTask,
                           didCompleteWithError error: Error?) {
        // A task this delegate already stopped (or replaced) reports here
        // too; its outcome was handled when it was stopped.
        guard task === self.dataTask else { return }
        dataTask = nil
        self.session?.finishTasksAndInvalidate()
        self.session = nil
        try? writeHandle?.close()
        writeHandle = nil

        if let error = error, !responseInfoLoaded {
            failAll(with: error)
            return
        }
        processPendingRequests()
        guard error == nil, contentLength > 0, bytesStaged == contentLength else {
            download = .stopped
            return
        }
        // Everything is delivered; anything still pending asked for bytes
        // past the end of the resource.
        let requests = pendingRequests
        pendingRequests.removeAll()
        for request in requests where !request.isFinished && !request.isCancelled {
            request.finishLoading()
        }
        if memoryBuffer == nil {
            commitStaging()
        }
        discardStaging()
    }

    /// The upstream is a playlist / manifest or has no length (a live
    /// stream). Nothing here can serve it, and a later request would just
    /// download it again, so the error is terminal.
    private func handleUnsupportedResponse(_ error: NSError) {
        terminalError = error
        stopUpstream()
        discardStaging()
        guard let handOff = onUnsupportedResponse else {
            failAll(with: error)
            return
        }
        onUnsupportedResponse = nil
        DispatchQueue.main.async {
            handOff()
            self.processingQueue.async {
                self.failAll(with: error)
            }
        }
    }

    // MARK: - Content type

    /// AVFoundation wants a UTI in `contentType`, not a MIME type. Only
    /// audiovisual types are returned; anything else is left to
    /// AVFoundation rather than declared as something it can't decode.
    static func uti(forMIMEType mimeType: String?) -> String? {
        guard let mime = mimeType?.lowercased(), !mime.isEmpty else { return nil }
        if #available(iOS 14.0, *) {
            guard let type = UTType(mimeType: mime), type.conforms(to: .audiovisualContent) else { return nil }
            return type.identifier
        }
        return nil
    }

    static func uti(forPathExtension pathExtension: String) -> String? {
        guard !pathExtension.isEmpty else { return nil }
        if #available(iOS 14.0, *) {
            guard let type = UTType(filenameExtension: pathExtension.lowercased()),
                  type.conforms(to: .audiovisualContent) else { return nil }
            return type.identifier
        }
        return nil
    }
}
