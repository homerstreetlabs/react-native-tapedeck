// CachingResourceLoaderDelegate.swift
// AVAssetResourceLoaderDelegate that serves byte-range requests from the
// disk cache when possible and falls through to URLSession on miss.
//
// This is a baseline implementation. AVPlayer is finicky with the resource
// loader (in particular: every range it asks for must eventually be filled
// or `finishLoading(with:)`-failed). Treat this code as load-bearing under
// review and lean on the manual test plan in the PR.

import Foundation
import AVFoundation

final class CachingResourceLoaderDelegate: NSObject, AVAssetResourceLoaderDelegate, URLSessionDataDelegate {

    private let cacheKey: String
    private let upstreamURL: URL
    private weak var cache: AudioCache?

    private let processingQueue = DispatchQueue(label: "com.rnap.audiocache.loader", qos: .userInitiated)
    private var pendingRequests: [AVAssetResourceLoadingRequest] = []

    private var session: URLSession?
    private var dataTask: URLSessionDataTask?
    private var responseInfoLoaded = false
    private var contentLength: Int64 = 0
    private var contentType: String?

    // Where we accumulate bytes for the current upstream fetch, before a final
    // atomic move into the cache file.
    private var tempFileURL: URL?
    private var tempHandle: FileHandle?
    private var bytesWritten: Int64 = 0

    @objc public init(cacheKey: String, upstreamURL: URL, cache: AudioCache) {
        self.cacheKey = cacheKey
        self.upstreamURL = upstreamURL
        self.cache = cache
        super.init()
    }

    deinit {
        dataTask?.cancel()
        try? tempHandle?.close()
        if let url = tempFileURL {
            try? FileManager.default.removeItem(at: url)
        }
    }

    // MARK: - AVAssetResourceLoaderDelegate

    public func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                               shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        processingQueue.async {
            self.pendingRequests.append(loadingRequest)
            self.tryFulfill(loadingRequest)
        }
        return true
    }

    public func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                               didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        processingQueue.async {
            self.pendingRequests.removeAll { $0 === loadingRequest }
        }
    }

    // MARK: - Per-request fulfilment

    private func tryFulfill(_ request: AVAssetResourceLoadingRequest) {
        // Step 1 — try to serve entirely from disk.
        if let cache = cache,
           let fileURL = cache.fileURL(forKey: cacheKey),
           cache.fileExists(forKey: cacheKey),
           let dataReq = request.dataRequest,
           serveFromDisk(fileURL: fileURL, dataRequest: dataReq, contentInfoRequest: request.contentInformationRequest) {
            cache.recordHit(forKey: cacheKey)
            request.finishLoading()
            pendingRequests.removeAll { $0 === request }
            return
        }
        // Step 2 — start (or continue) an upstream fetch.
        cache?.recordMiss()
        if dataTask == nil {
            startUpstream()
        }
    }

    private func serveFromDisk(fileURL: URL,
                               dataRequest: AVAssetResourceLoadingDataRequest,
                               contentInfoRequest: AVAssetResourceLoadingContentInformationRequest?) -> Bool {
        guard let handle = try? FileHandle(forReadingFrom: fileURL) else { return false }
        defer { try? handle.close() }
        let attrs = try? FileManager.default.attributesOfItem(atPath: fileURL.path)
        let totalSize = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        if let info = contentInfoRequest {
            info.contentType = contentType ?? "audio/mpeg"
            info.contentLength = totalSize
            info.isByteRangeAccessSupported = true
        }
        let offset = UInt64(max(dataRequest.requestedOffset, 0))
        let length = dataRequest.requestedLength
        do {
            try handle.seek(toOffset: offset)
            // `FileHandle.read(upToCount:)` is `throws -> Data?`. Under
            // Swift 4.2 `try?` wrapped that into `Data??`, so this used
            // to need a second unwrap. Swift 5 flattens nested optionals
            // produced by `try?` (SE-0230), so one binding is both
            // sufficient and required — the old double unwrap no longer
            // compiles.
            if let data = try? handle.read(upToCount: length),
               !data.isEmpty {
                dataRequest.respond(with: data)
                return true
            }
        } catch {
            return false
        }
        return false
    }

    // MARK: - Upstream fetch

    private func startUpstream() {
        let config = URLSessionConfiguration.default
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        self.session = session
        var request = URLRequest(url: upstreamURL)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        // Always fetch the whole asset for v1. Byte-range coalescing is a
        // future optimisation; AVPlayer copes with us serving from a buffered
        // prefix for typical audio files.
        let task = session.dataTask(with: request)
        self.dataTask = task

        // Open temp file for streamed write.
        if let cacheURL = cache?.fileURL(forKey: cacheKey) {
            let tempURL = cacheURL.deletingLastPathComponent()
                .appendingPathComponent(cacheURL.lastPathComponent + ".part")
            try? FileManager.default.removeItem(at: tempURL)
            FileManager.default.createFile(atPath: tempURL.path, contents: nil)
            self.tempFileURL = tempURL
            self.tempHandle = try? FileHandle(forWritingTo: tempURL)
        }

        task.resume()
    }

    // MARK: - URLSessionDataDelegate

    public func urlSession(_ session: URLSession,
                           dataTask: URLSessionDataTask,
                           didReceive response: URLResponse,
                           completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if let http = response as? HTTPURLResponse {
            self.contentType = http.value(forHTTPHeaderField: "Content-Type")
        }
        self.contentLength = response.expectedContentLength
        self.responseInfoLoaded = true
        processingQueue.async { self.fillContentInfoOnPending() }
        completionHandler(.allow)
    }

    public func urlSession(_ session: URLSession,
                           dataTask: URLSessionDataTask,
                           didReceive data: Data) {
        do {
            try tempHandle?.write(contentsOf: data)
            bytesWritten += Int64(data.count)
        } catch {
            // Disk-full or other write failure — abandon the cache entry
            // but let playback continue from network.
            try? tempHandle?.close()
            tempHandle = nil
            if let url = tempFileURL { try? FileManager.default.removeItem(at: url) }
            tempFileURL = nil
        }
        processingQueue.async { self.feedPending(with: data) }
    }

    public func urlSession(_ session: URLSession,
                           task: URLSessionTask,
                           didCompleteWithError error: Error?) {
        processingQueue.async {
            try? self.tempHandle?.close()
            self.tempHandle = nil
            if error == nil, let tempURL = self.tempFileURL,
               let cache = self.cache,
               let dest = cache.fileURL(forKey: self.cacheKey) {
                try? FileManager.default.removeItem(at: dest)
                do {
                    try FileManager.default.moveItem(at: tempURL, to: dest)
                    cache.commit(key: self.cacheKey, fileSize: self.bytesWritten)
                } catch {
                    // best-effort
                }
            } else if let tempURL = self.tempFileURL {
                try? FileManager.default.removeItem(at: tempURL)
            }
            self.tempFileURL = nil

            if let error = error {
                for r in self.pendingRequests { r.finishLoading(with: error) }
            } else {
                for r in self.pendingRequests { r.finishLoading() }
            }
            self.pendingRequests.removeAll()
        }
    }

    // MARK: - Streaming response to AVPlayer

    private var receivedData = Data()

    private func feedPending(with newData: Data) {
        receivedData.append(newData)
        for request in pendingRequests {
            if let info = request.contentInformationRequest, !info.isByteRangeAccessSupported {
                info.isByteRangeAccessSupported = true
                info.contentType = contentType ?? "audio/mpeg"
                info.contentLength = contentLength
            }
            guard let dataReq = request.dataRequest else { continue }
            let requestedOffset = dataReq.currentOffset
            let bufferStart: Int64 = 0
            let bufferEnd = Int64(receivedData.count)
            guard requestedOffset >= bufferStart, requestedOffset < bufferEnd else { continue }
            let from = Int(requestedOffset - bufferStart)
            let availableLen = receivedData.count - from
            let want = dataReq.requestedLength
            let n = min(want, availableLen)
            if n > 0 {
                let slice = receivedData.subdata(in: from..<(from + n))
                dataReq.respond(with: slice)
            }
        }
    }

    private func fillContentInfoOnPending() {
        for request in pendingRequests {
            if let info = request.contentInformationRequest {
                info.isByteRangeAccessSupported = true
                info.contentType = contentType ?? "audio/mpeg"
                info.contentLength = contentLength
            }
        }
    }
}
