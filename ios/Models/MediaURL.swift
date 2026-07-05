//
//  MediaURL.swift
//  react-native-audio-player
//
//  Created by David Chavez on 12.08.17.
//  Copyright © 2017 David Chavez. All rights reserved.
//

import Foundation
import React

struct MediaURL {
    let value: URL
    let isLocal: Bool
    private let originalObject: Any

    init?(object: Any?) {
        guard let object = object else { return nil }

        // Resolve the raw URL string from either the dictionary form
        // ({ uri | url, bundle? }) or a bare string. Use safe optional
        // binding — a malformed payload (missing/empty uri) fails the
        // initializer instead of force-crashing.
        let rawUrl: String
        if let localObject = object as? [String: Any] {
            guard
                let uri = (localObject["uri"] as? String)
                    ?? (localObject["url"] as? String)
            else {
                return nil
            }
            if let bundleName = localObject["bundle"] as? String {
                rawUrl = String(format: "%@.bundle/%@", bundleName, uri)
            } else {
                rawUrl = uri
            }
        } else if let str = object as? String {
            rawUrl = str
        } else {
            return nil
        }

        // Guard empty / whitespace-only strings. RCTConvert.nsurl("")
        // returns a degenerate NSURL that succeeds here but crashes
        // later in URL._bridgeToObjectiveC() when handed to
        // URLSession.dataTask(with:) — see Track.getArtwork. Failing
        // the init instead means artworkURL becomes nil, which
        // getArtwork already handles by calling handler(nil).
        guard !rawUrl.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else {
            return nil
        }

        // RCTConvert.nsurl is typed URL! — bind through a guard so a
        // nil (unparseable URL) fails the init rather than storing a
        // nil-backed non-optional URL.
        guard let resolved: URL = RCTConvert.nsurl(rawUrl) else {
            return nil
        }

        self.originalObject = object
        self.isLocal = !MediaURL.isRemote(rawUrl)
        self.value = resolved
    }

    /// Returns true for http(s) URLs; everything else (file://, bare
    /// paths like /path/to/file.mp3, asset names like "song.mp3",
    /// bundle-relative paths) is treated as local.
    private static func isRemote(_ url: String) -> Bool {
        let lower = url.lowercased()
        return lower.hasPrefix("http://") || lower.hasPrefix("https://")
    }
}
