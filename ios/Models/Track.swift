//
//  Track.swift
//  react-native-audio-player
//
//  Created by David Chavez on 12.08.17.
//  Copyright © 2017 David Chavez. All rights reserved.
//
// Modified 2026-05-10 for react-native-audio-player: add optional
// `cacheKey` carried from JS so the audio-cache playback path (C1
// follow-up) can key cache entries by something other than the URL
// (e.g. an opaque content hash for rotating signed URLs). See
// docs/design/audio-cache.md § 3 — Option B.

import Foundation
import MediaPlayer
import AVFoundation

class Track: AudioItem, TimePitching, AssetOptionsProviding, DurationProviding {
    let url: MediaURL

    @objc var title: String?
    @objc var artist: String?

    var date: String?
    var desc: String?
    var genre: String?
    var duration: Double?
    var artworkURL: MediaURL?
    let headers: [String: Any]?
    var userAgent: String?
    let pitchAlgorithm: String?
    var isLiveStream: Bool?

    /// Adaptive-streaming type declared by the app: `default`, `hls`,
    /// `dash` or `smoothstreaming`.
    ///
    /// This is the authoritative signal for keeping manifests out of the
    /// byte-range cache. Sniffing the URL suffix misses HLS served from
    /// an extensionless or redirecting endpoint, and a cache-fronted
    /// manifest fails to play at all (`source / resource unavailable`),
    /// so we prefer what the app told us.
    let type: String?

    /// Optional stable cache key (C1 follow-up). When the JS layer has
    /// a `cacheKeyTransform` configured, it computes the resolved key
    /// at `add()` / `load()` time and ships it alongside the URL so
    /// the playback-path cache uses the same key as `prefetch`. When
    /// absent, the cache keys by the URL string.
    var cacheKey: String?

    var album: String?
    var artwork: MPMediaItemArtwork?

    private var originalObject: [String: Any] = [:]

    init?(dictionary: [String: Any]) {
        guard let url = MediaURL(object: dictionary["url"]) else { return nil }
        self.url = url
        self.headers = dictionary["headers"] as? [String: Any]
        self.userAgent = dictionary["userAgent"] as? String
        self.pitchAlgorithm = dictionary["pitchAlgorithm"] as? String
        self.cacheKey = dictionary["cacheKey"] as? String
        self.type = dictionary["type"] as? String

        updateMetadata(dictionary: dictionary);
    }


    // MARK: - Public Interface

    func toObject() -> [String: Any] {
        return originalObject
    }

    func updateMetadata(dictionary: [String: Any]) {
        // Non-destructive for partial updates: when a field isn't
        // present in the merge dict, keep what we already have. This
        // matters for stream-driven merges (ICY/ID3 commonly deliver
        // just title+artist for podcasts) — they must not wipe artwork
        // or album the app set when the track was added.
        self.title = (dictionary["title"] as? String) ?? self.title
        self.artist = (dictionary["artist"] as? String) ?? self.artist
        self.date = (dictionary["date"] as? String) ?? self.date
        self.album = (dictionary["album"] as? String) ?? self.album
        self.genre = (dictionary["genre"] as? String) ?? self.genre
        self.desc = (dictionary["description"] as? String) ?? self.desc
        self.duration = (dictionary["duration"] as? Double) ?? self.duration
        // Only replace artwork when the update carries the "artwork"
        // key (present-but-empty still wipes — explicit clear).
        if dictionary.keys.contains("artwork") {
            self.artworkURL = MediaURL(object: dictionary["artwork"])
        }
        self.isLiveStream = (dictionary["isLiveStream"] as? Bool) ?? self.isLiveStream

        self.originalObject = self.originalObject.merging(dictionary) { (_, new) in new }
    }

    // MARK: - AudioItem Protocol

    func getSourceUrl() -> String {
        // "" for a placeholder track whose source has not been resolved
        // yet. `URL(string:)` rejects "", so `AVPlayerWrapper.load` takes
        // its else branch: `clearCurrentItem()` plus an
        // `.invalidSourceUrl` `PlaybackError`. That is a deliberate loud
        // failure, not a no-op — a placeholder reaching the player with
        // its URL still unfilled is a caller bug, and reporting it beats
        // handing AVFoundation a bogus asset (which is what 6.0.9 did;
        // see the `isLocal` note in MediaURL's empty-string branch).
        guard let value = url.value else { return "" }
        return url.isLocal ? value.path : value.absoluteString
    }

    func getArtist() -> String? {
        return artist
    }

    func getTitle() -> String? {
        return title
    }

    func getAlbumTitle() -> String? {
        return album
    }

    func getSourceType() -> SourceType {
        return url.isLocal ? .file : .stream
    }

    func getArtwork(_ handler: @escaping (UIImage?) -> Void) {
        // A nil `value` means the app supplied an empty artwork string.
        // Bail before it reaches URLSession.dataTask(with:), which
        // crashes in URL._bridgeToObjectiveC() on the degenerate URL
        // RCTConvert hands back for "".
        guard let media = artworkURL, let artworkURL = media.value else {
            handler(nil)
            return
        }

        if media.isLocal {
            let image = UIImage.init(contentsOfFile: artworkURL.path);
            handler(image);
        } else {
            URLSession.shared.dataTask(with: artworkURL, completionHandler: { (data, _, error) in
                if let data = data, let artwork = UIImage(data: data), error == nil {
                    handler(artwork)
                } else {
                    handler(nil)
                }
            }).resume()
        }
    }

    // MARK: - DurationProviding Protocol

    /// The duration the app supplied on the track, if any. Lets the
    /// lock screen show a real length (and a seekable scrubber) before
    /// playback starts, rather than `--:--`. Superseded by the real
    /// value once AVFoundation resolves one.
    func getDuration() -> Double? {
        return duration
    }

    // MARK: - TimePitching Protocol

    func getPitchAlgorithmType() -> AVAudioTimePitchAlgorithm {
        if let pitchAlgorithm = pitchAlgorithm {
            switch pitchAlgorithm {
            case PitchAlgorithm.linear.rawValue:
                return .varispeed
            case PitchAlgorithm.music.rawValue:
                return .spectral
            default: // voice
                return .timeDomain
            }
        }

        return .timeDomain
    }

    // MARK: - Authorizing Protocol

    func getAssetOptions() -> [String: Any] {
        var options: [String: Any] = [:]
        if let headers = headers {
            options["AVURLAssetHTTPHeaderFieldsKey"] = headers
        }
        if #available(iOS 16, *) {
            if let userAgent = userAgent {
                // there is now an official, working way to set the user-agent for every request
                // https://developer.apple.com/documentation/avfoundation/avurlassethttpuseragentkey
                options[AVURLAssetHTTPUserAgentKey] = userAgent
            }
        }
        return options
    }

}
