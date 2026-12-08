// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
//
//  Metadata.swift
//  react-native-tapedeck
//
//  Created by David Chavez on 23.06.19.
//  Copyright © 2019 David Chavez. All rights reserved.
//

import Foundation
import MediaPlayer

struct Metadata {
    private static var currentImageTask: URLSessionDataTask?

    static func update(for player: AudioPlayer, with metadata: [String: Any]) {
        var ret: [NowPlayingInfoKeyValue] = []

        if let title = metadata["title"] as? String {
            ret.append(MediaItemProperty.title(title))
        }

        if let artist = metadata["artist"] as? String {
            ret.append(MediaItemProperty.artist(artist))
        }

        if let album = metadata["album"] as? String {
            ret.append(MediaItemProperty.albumTitle(album))
        }

        if let duration = metadata["duration"] as? Double {
            ret.append(MediaItemProperty.duration(duration))
        }

        if let elapsedTime = metadata["elapsedTime"] as? Double {
            ret.append(NowPlayingInfoProperty.elapsedPlaybackTime(elapsedTime))
        }

        if let isLiveStream = metadata["isLiveStream"] as? Bool {
            ret.append(NowPlayingInfoProperty.isLiveStream(isLiveStream))
        }

        player.nowPlayingInfoController.set(keyValues: ret)

        // Only mutate artwork when this update actually carries an
        // "artwork" field. Partial / stream-driven merges (ICY/ID3 on
        // most podcast streams deliver title+artist but no embedded
        // art) must NOT wipe artwork the app already set from the
        // track. Full track loads and explicit updateMetadataForTrack
        // calls always include the key, so they keep set/clear
        // semantics unchanged.
        guard metadata.keys.contains("artwork") else { return }

        // Cancel any in-flight download only when we know we're about
        // to either replace it or explicitly clear it.
        currentImageTask?.cancel()
        // `play()` resends the artwork the lock screen already shows, so
        // removing the image here would blank it on every play.
        let artworkRequest = player.nowPlayingInfoController.beginArtworkRequest(clearingArtwork: false)

        // A nil `value` is an empty artwork string — same outcome as no
        // artwork at all: clear it rather than handing URLSession the
        // degenerate URL RCTConvert returns for "".
        if let artworkURL = MediaURL(object: metadata["artwork"])?.value {
            currentImageTask = URLSession.shared.dataTask(with: artworkURL, completionHandler: { [weak player] (data, _, error) in
                if let data = data, let image = UIImage(data: data), error == nil {
                    let artwork = MPMediaItemArtwork(boundsSize: image.size, requestHandler: { (size) -> UIImage in
                        return image
                    })
                    player?.nowPlayingInfoController.set(artwork: artwork, forRequest: artworkRequest)
                }
            })

            currentImageTask?.resume()
        } else {
            player.nowPlayingInfoController.set(artwork: nil, forRequest: artworkRequest)
        }
    }
}
