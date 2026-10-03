//
//  File.swift
//  SwiftAudio
//
//  Created by Jørgen Henrichsen on 20/03/2018.
//

import Foundation
import MediaPlayer

public protocol RemoteCommandable {
    func getCommands() ->  [RemoteCommand]
}

public class RemoteCommandController {
        
    private let center: MPRemoteCommandCenter
    
    weak var audioPlayer: AudioPlayer?
    
    var commandTargetPointers: [String: Any] = [:]
    private var enabledCommands: [RemoteCommand] = []

    /// [react-native-audio-player] The controller that most recently
    /// enabled commands on the shared command center. Main queue only.
    private static weak var commandOwner: RemoteCommandController?

    /// [react-native-audio-player] Set while `removeAllTargets()` runs for
    /// a controller that no longer owns the command center: its targets
    /// are removed, but the enabled state belongs to the newer owner.
    private var keepsEnabledState = false

    /**
     Create a new RemoteCommandController.
     
     - parameter remoteCommandCenter: The MPRemoteCommandCenter used. Default is `MPRemoteCommandCenter.shared()`
     */
    public init(remoteCommandCenter: MPRemoteCommandCenter = MPRemoteCommandCenter.shared()) {
        center = remoteCommandCenter
    }
    
    /// Item loads call this from several queues, and `enabledCommands` and
    /// `commandTargetPointers` have no lock, so the work runs on main. Each
    /// skip passes the same commands, and re-targeting them would leave every
    /// command without a target between the remove and the add.
    internal func enable(commands: [RemoteCommand]) {
        DispatchQueue.main.async {
            guard commands != self.enabledCommands else { return }
            let commandsToDisable = self.enabledCommands.filter { command in
                !commands.contains(where: { $0.description == command.description })
            }

            self.enabledCommands = commands
            RemoteCommandController.commandOwner = self
            commands.forEach { self.enable(command: $0) }
            self.disable(commands: commandsToDisable)
        }
    }
    
    internal func disable(commands: [RemoteCommand]) {
        commands.forEach { self.disable(command: $0) }
    }
    
    /// [react-native-audio-player] Removes all targets this controller
    /// registered and disables the commands it enabled.
    ///
    /// `MPRemoteCommandCenter.shared()` is process-wide and outlives the
    /// player. Without this, a player that is torn down (a JS reload
    /// deallocates the module) leaves its targets registered, and the
    /// next player stacks a second set on top. Runs on main, like
    /// `enable(commands:)`. Clearing `enabledCommands` makes the next
    /// `enable(commands:)` register again instead of matching the old
    /// list and returning early.
    ///
    /// The work is queued, so a newer controller may already have enabled
    /// the same commands by the time it runs. In that case only this
    /// controller's targets are removed and the commands stay enabled.
    public func removeAllTargets() {
        DispatchQueue.main.async {
            let commands = self.enabledCommands
            self.enabledCommands = []
            let owner = RemoteCommandController.commandOwner
            self.keepsEnabledState = owner != nil && owner !== self
            self.disable(commands: commands)
            self.keepsEnabledState = false
            if owner === self {
                RemoteCommandController.commandOwner = nil
            }
        }
    }

    private func enableCommand<Command: RemoteCommandProtocol>(_ command: Command) {
        let remoteCommand = center[keyPath: command.commandKeyPath]
        remoteCommand.isEnabled = true
        removeOwnTarget(id: command.id, from: remoteCommand)
        commandTargetPointers[command.id] = remoteCommand.addTarget(handler: self[keyPath: command.handlerKeyPath])
    }
    
    private func disableCommand<Command: RemoteCommandProtocol>(_ command: Command) {
        let remoteCommand = center[keyPath: command.commandKeyPath]
        if !keepsEnabledState {
            remoteCommand.isEnabled = false
        }
        removeOwnTarget(id: command.id, from: remoteCommand)
    }

    /// [react-native-audio-player] Removes only the target this controller
    /// added for `id`.
    ///
    /// `removeTarget(nil)` removes *every* target on the command, which
    /// includes targets the host app or another SDK registered on the
    /// shared command center. Passing the dictionary lookup straight
    /// through did exactly that whenever no token was stored yet (the
    /// first enable of each command, or any disable of a command that
    /// was never enabled).
    private func removeOwnTarget(id: String, from remoteCommand: MPRemoteCommand) {
        guard let token = commandTargetPointers.removeValue(forKey: id) else { return }
        remoteCommand.removeTarget(token)
    }
    
    private func enable(command: RemoteCommand) {
        switch command {
        case .play: self.enableCommand(PlayBackCommand.play)
        case .pause: self.enableCommand(PlayBackCommand.pause)
        case .stop: self.enableCommand(PlayBackCommand.stop)
        case .togglePlayPause: self.enableCommand(PlayBackCommand.togglePlayPause)
        case .next: self.enableCommand(PlayBackCommand.nextTrack)
        case .previous: self.enableCommand(PlayBackCommand.previousTrack)
        case .changePlaybackPosition: self.enableCommand(ChangePlaybackPositionCommand.changePlaybackPosition)
        case .skipForward(let preferredIntervals): self.enableCommand(SkipIntervalCommand.skipForward.set(preferredIntervals: preferredIntervals))
        case .skipBackward(let preferredIntervals): self.enableCommand(SkipIntervalCommand.skipBackward.set(preferredIntervals: preferredIntervals))
        case .like(let isActive, let localizedTitle, let localizedShortTitle):
            self.enableCommand(FeedbackCommand.like.set(isActive: isActive, localizedTitle: localizedTitle, localizedShortTitle: localizedShortTitle))
        case .dislike(let isActive, let localizedTitle, let localizedShortTitle):
            self.enableCommand(FeedbackCommand.dislike.set(isActive: isActive, localizedTitle: localizedTitle, localizedShortTitle: localizedShortTitle))
        case .bookmark(let isActive, let localizedTitle, let localizedShortTitle):
            self.enableCommand(FeedbackCommand.bookmark.set(isActive: isActive, localizedTitle: localizedTitle, localizedShortTitle: localizedShortTitle))
        }
    }
    
    private func disable(command: RemoteCommand) {
        switch command {
        case .play: self.disableCommand(PlayBackCommand.play)
        case .pause: self.disableCommand(PlayBackCommand.pause)
        case .stop: self.disableCommand(PlayBackCommand.stop)
        case .togglePlayPause: self.disableCommand(PlayBackCommand.togglePlayPause)
        case .next: self.disableCommand(PlayBackCommand.nextTrack)
        case .previous: self.disableCommand(PlayBackCommand.previousTrack)
        case .changePlaybackPosition: self.disableCommand(ChangePlaybackPositionCommand.changePlaybackPosition)
        case .skipForward(_): self.disableCommand(SkipIntervalCommand.skipForward)
        case .skipBackward(_): self.disableCommand(SkipIntervalCommand.skipBackward)
        case .like(_, _, _): self.disableCommand(FeedbackCommand.like)
        case .dislike(_, _, _): self.disableCommand(FeedbackCommand.dislike)
        case .bookmark(_, _, _): self.disableCommand(FeedbackCommand.bookmark)
        }
    }
    
    // MARK: - Handlers
    
    public lazy var handlePlayCommand: RemoteCommandHandler = handlePlayCommandDefault
    public lazy var handlePauseCommand: RemoteCommandHandler = handlePauseCommandDefault
    public lazy var handleStopCommand: RemoteCommandHandler = handleStopCommandDefault
    public lazy var handleTogglePlayPauseCommand: RemoteCommandHandler = handleTogglePlayPauseCommandDefault
    public lazy var handleSkipForwardCommand: RemoteCommandHandler  = handleSkipForwardCommandDefault
    public lazy var handleSkipBackwardCommand: RemoteCommandHandler = handleSkipBackwardDefault
    public lazy var handleChangePlaybackPositionCommand: RemoteCommandHandler  = handleChangePlaybackPositionCommandDefault
    public lazy var handleNextTrackCommand: RemoteCommandHandler = handleNextTrackCommandDefault
    public lazy var handlePreviousTrackCommand: RemoteCommandHandler = handlePreviousTrackCommandDefault
    public lazy var handleLikeCommand: RemoteCommandHandler = handleLikeCommandDefault
    public lazy var handleDislikeCommand: RemoteCommandHandler = handleDislikeCommandDefault
    public lazy var handleBookmarkCommand: RemoteCommandHandler = handleBookmarkCommandDefault
    
    private func handlePlayCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let audioPlayer = audioPlayer {
            audioPlayer.play()
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handlePauseCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let audioPlayer = audioPlayer {
            audioPlayer.pause()
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleStopCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let audioPlayer = audioPlayer {
            audioPlayer.stop()
            return .success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleTogglePlayPauseCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let audioPlayer = audioPlayer {
            audioPlayer.togglePlaying()
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleSkipForwardCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let command = event.command as? MPSkipIntervalCommand,
            let interval = command.preferredIntervals.first,
            let audioPlayer = audioPlayer {
            audioPlayer.seek(to: audioPlayer.currentTime + Double(truncating: interval))
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleSkipBackwardDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let command = event.command as? MPSkipIntervalCommand,
            let interval = command.preferredIntervals.first,
            let audioPlayer = audioPlayer {
            audioPlayer.seek(to: audioPlayer.currentTime - Double(truncating: interval))
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleChangePlaybackPositionCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let event = event as? MPChangePlaybackPositionCommandEvent,
            let audioPlayer = audioPlayer {
            audioPlayer.seek(to: event.positionTime)
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleNextTrackCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let player = audioPlayer as? QueuedAudioPlayer {
            player.next()
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handlePreviousTrackCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        if let player = audioPlayer as? QueuedAudioPlayer {
            player.previous()
            return MPRemoteCommandHandlerStatus.success
        }
        return MPRemoteCommandHandlerStatus.commandFailed
    }
    
    private func handleLikeCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        MPRemoteCommandHandlerStatus.success
    }
    
    private func handleDislikeCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        MPRemoteCommandHandlerStatus.success
    }
    
    private func handleBookmarkCommandDefault(event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        MPRemoteCommandHandlerStatus.success
    }
    
    private func getRemoteCommandHandlerStatus(forError error: Error) -> MPRemoteCommandHandlerStatus {
        return error is AudioPlayerError.QueueError
            ? MPRemoteCommandHandlerStatus.noSuchContent
            : MPRemoteCommandHandlerStatus.commandFailed
    }
    
}
