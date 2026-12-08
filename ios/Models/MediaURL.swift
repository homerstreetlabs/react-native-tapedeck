// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
//
//  MediaURL.swift
//  react-native-tapedeck
//
//  Created by David Chavez on 12.08.17.
//  Copyright © 2017 David Chavez. All rights reserved.
//

import Foundation
import React

struct MediaURL {
    /// `nil` when the app supplied an empty URL.
    ///
    /// An empty `url` is a legitimate, widely-used queue pattern: apps
    /// stage placeholder entries whose real source is resolved lazily
    /// (signed CDN URLs, offline lookups) and fill it in via `add()` /
    /// `load()` just before the track plays. Those entries have to be
    /// addable, so an empty URL must not fail `Track.init?` — see the
    /// note on the empty-string branch below.
    let value: URL?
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

        // Empty / whitespace-only strings resolve to a nil `value`
        // rather than failing the initializer.
        //
        // RCTConvert.nsurl("") does not fail — it falls through to its
        // "assume a bundle-relative resource path" branch and hands back
        // a file URL pointing at the app bundle. That degenerate URL
        // crashes later in URL._bridgeToObjectiveC() when passed to
        // URLSession.dataTask(with:) (see Track.getArtwork), so it must
        // not be stored.
        //
        // Failing the whole initializer is too blunt, though: `Track`
        // requires its `url`, so a nil here makes `Track.init?` fail and
        // `add()` reject the entire batch with `invalid_track_object`.
        // That breaks placeholder queues — the common pattern of adding
        // upcoming tracks with `url: ''` and resolving the real source
        // just before playing. Modelling "no source yet" as a nil
        // `value` keeps such tracks addable while still keeping the
        // degenerate URL away from AVFoundation and URLSession:
        // `getSourceUrl()` returns "", which no consumer can turn into a
        // loadable URL.
        //
        // `isLocal` is false here, and that is load-bearing. It does not
        // agree with `isRemote("")`, which returns false and would make
        // the general path below set `isLocal = true` — do not "fix" it
        // to match. Consumers branch on `isLocal` to choose a parser, and
        // only the remote branch rejects "":
        //
        //     URL(string: "")          -> nil            (skipped)
        //     URL(fileURLWithPath: "") -> the CWD URL     (non-nil junk)
        //
        // So with `isLocal = true`, `getSourceType()` would return `.file`
        // and both `AVPlayerWrapper.load(from:type:)` and the preload
        // batching in `TrackPlayer.prefetchNext` would accept that CWD URL
        // and hand it to AVFoundation — exactly what 6.0.9 did.
        let trimmed = rawUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            self.originalObject = object
            self.isLocal = false
            self.value = nil
            return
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
