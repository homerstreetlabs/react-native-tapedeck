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
        originalObject = object

        if let localObject = object as? [String: Any] {
            var url = localObject["uri"] as? String ?? localObject["url"] as! String

            // { uri: "song.mp3", bundle: "Sounds" } → "Sounds.bundle/song.mp3"
            if let bundleName = localObject["bundle"] as? String {
                url = String(format: "%@.bundle/%@", bundleName, url)
            }

            isLocal = !MediaURL.isRemote(url)
            value = RCTConvert.nsurl(url)
        } else {
            let url = object as! String
            isLocal = !MediaURL.isRemote(url)
            value = RCTConvert.nsurl(url)
        }
    }

    /// Returns true for http(s) URLs; everything else (file://, bare
    /// paths like /path/to/file.mp3, asset names like "song.mp3",
    /// bundle-relative paths) is treated as local.
    private static func isRemote(_ url: String) -> Bool {
        let lower = url.lowercased()
        return lower.hasPrefix("http://") || lower.hasPrefix("https://")
    }
}
