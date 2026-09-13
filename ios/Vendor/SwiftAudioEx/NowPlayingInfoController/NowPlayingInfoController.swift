//
//  MediaInfoController.swift
//  SwiftAudio
//
//  Created by Jørgen Henrichsen on 15/03/2018.
//

import Foundation
import MediaPlayer

public class NowPlayingInfoController: NowPlayingInfoControllerProtocol {
    private var infoQueue: DispatchQueueType = DispatchQueue(
        label: "NowPlayingInfoController.infoQueue",
        attributes: .concurrent
    )

    private(set) var infoCenter: NowPlayingInfoCenter
    private(set) var info: [String: Any] = [:]
    private var infoChangedAt = ProcessInfo.processInfo.systemUptime
    private var artworkRequest: UUID?
    
    public required init() {
        infoCenter = MPNowPlayingInfoCenter.default()
    }

    /// Used for testing purposes.
    public required init(dispatchQueue: DispatchQueueType, infoCenter: NowPlayingInfoCenter) {
        infoQueue = dispatchQueue
        self.infoCenter = infoCenter
    }
    
    public required init(infoCenter: NowPlayingInfoCenter = MPNowPlayingInfoCenter.default()) {
        self.infoCenter = infoCenter
    }
    
    public func set(keyValues: [NowPlayingInfoKeyValue]) {
        infoQueue.async(flags: .barrier) { [weak self] in
            guard let self = self else { return }
            self.merge(keyValues)
            self.update()
        }
    }

    public func setWithoutUpdate(keyValues: [NowPlayingInfoKeyValue]) {
        infoQueue.async(flags: .barrier) { [weak self] in
            guard let self = self else { return }
            self.merge(keyValues)
        }
    }
    
    public func set(keyValue: NowPlayingInfoKeyValue) {
        infoQueue.async(flags: .barrier) { [weak self] in
            guard let self = self else { return }
            self.merge([keyValue])
            self.update()
        }
    }

    public func beginArtworkRequest(clearingArtwork: Bool) -> UUID {
        let request = UUID()
        infoQueue.async(flags: .barrier) { [weak self] in
            guard let self = self else { return }
            self.artworkRequest = request
            if clearingArtwork {
                self.merge([MediaItemProperty.artwork(nil)])
            }
        }
        return request
    }

    public func set(artwork: MPMediaItemArtwork?, forRequest request: UUID) {
        infoQueue.async(flags: .barrier) { [weak self] in
            guard let self = self, self.artworkRequest == request else { return }
            self.merge([MediaItemProperty.artwork(artwork)])
            self.update()
        }
    }
   
    private func update() {
        infoCenter.nowPlayingInfo = info
    }
    
    public func clear() {
        infoQueue.async(flags: .barrier) { [weak self] in
            guard let self = self else { return }
            self.info = [:]
            self.artworkRequest = nil
            self.infoCenter.nowPlayingInfo = nil
        }
    }

    /// The system extrapolates the displayed position from the last
    /// published elapsed time and rate, so every publish must carry the
    /// elapsed time as of now. Re-sending the value stored at an earlier
    /// update moves the scrubber back.
    private func merge(_ keyValues: [NowPlayingInfoKeyValue]) {
        let now = ProcessInfo.processInfo.systemUptime
        if let elapsed = info[MPNowPlayingInfoPropertyElapsedPlaybackTime] as? Double,
           let rate = info[MPNowPlayingInfoPropertyPlaybackRate] as? Double {
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = NSNumber(value: elapsed + rate * (now - infoChangedAt))
        }
        infoChangedAt = now
        keyValues.forEach { info[$0.getKey()] = $0.getValue() }
    }
    
}
