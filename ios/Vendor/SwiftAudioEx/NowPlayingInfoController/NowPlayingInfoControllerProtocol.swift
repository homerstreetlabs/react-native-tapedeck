//
//  NowPlayingInfoControllerProtocol.swift
//  SwiftAudio
//
//  Created by Jørgen Henrichsen on 28/02/2019.
//

import Foundation
import MediaPlayer


public protocol NowPlayingInfoControllerProtocol {
    
    init()
    
    init(infoCenter: NowPlayingInfoCenter)
    
    func set(keyValue: NowPlayingInfoKeyValue)
    
    func set(keyValues: [NowPlayingInfoKeyValue])
    
    func setWithoutUpdate(keyValues: [NowPlayingInfoKeyValue])

    /// Supersedes every earlier artwork request. Only the newest request
    /// can publish artwork, so a slow download for a previous item cannot
    /// overwrite the current one.
    func beginArtworkRequest(clearingArtwork: Bool) -> UUID

    func set(artwork: MPMediaItemArtwork?, forRequest request: UUID)
    
    func clear()
    
}
