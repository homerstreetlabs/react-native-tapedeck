//
//  QueuedAudioPlayer.swift
//  SwiftAudio
//
//  Created by Jørgen Henrichsen on 24/03/2018.
//

import Foundation
import MediaPlayer

/**
 An audio player that can keep track of a queue of AudioItems.
 */
public class QueuedAudioPlayer: AudioPlayer, QueueManagerDelegate {
    let queue: QueueManager = QueueManager<AudioItem>()
    /// The index of `lastItem`, which the next change event reports. A queue
    /// edit that shifts the current item without changing it updates this too.
    fileprivate var lastIndex: Int = -1
    fileprivate var lastItem: AudioItem? = nil

    /// [react-native-tapedeck] The reason the next `event.currentItem`
    /// emission reports. Set right before a queue operation that may change
    /// the current item (see `withChangeReason`), consumed by
    /// `onCurrentItemChanged`, and otherwise `.playlistChanged` — which
    /// covers add, load, remove, move and clear.
    fileprivate var pendingChangeReason: CurrentItemChangeReason = .playlistChanged

    /// Runs `body` with `reason` as the pending change reason and restores
    /// the default afterwards, so a reason can't leak into a later event
    /// when `body` turns out not to change the current item (e.g. `next()`
    /// on the last item).
    private func withChangeReason<T>(_ reason: CurrentItemChangeReason, _ body: () throws -> T) rethrows -> T {
        pendingChangeReason = reason
        defer { pendingChangeReason = .playlistChanged }
        return try body()
    }

    public override init(nowPlayingInfoController: NowPlayingInfoControllerProtocol = NowPlayingInfoController(), remoteCommandController: RemoteCommandController = RemoteCommandController()) {
        super.init(nowPlayingInfoController: nowPlayingInfoController, remoteCommandController: remoteCommandController)
        queue.delegate = self
    }

    /// The repeat mode for the queue player.
    public var repeatMode: RepeatMode = .off

    public override var currentItem: AudioItem? {
        queue.current
    }

    /**
     The index of the current item.
     */
    public var currentIndex: Int {
        queue.currentIndex
    }

    override public func clear() {
        queue.clearQueue()
        super.clear()
    }

    /**
     All items currently in the queue.
     */
    public var items: [AudioItem] {
        queue.items
    }

    /**
     The previous items held by the queue.
     */
    public var previousItems: [AudioItem] {
        queue.previousItems
    }

    /**
     The upcoming items in the queue.
     */
    public var nextItems: [AudioItem] {
        queue.nextItems
    }

    /**
     Will replace the current item with a new one and load it into the player.

     - parameter item: The AudioItem to replace the current item.
     - parameter playWhenReady: Optional, whether to start playback when the item is ready.
     */
    public override func load(item: AudioItem, playWhenReady: Bool? = nil) {
        handlePlayWhenReady(playWhenReady) {
            queue.replaceCurrentItem(with: item)
        }
    }

    /**
     Add a single item to the queue.

     - parameter item: The item to add.
     - parameter playWhenReady: Optional, whether to start playback when the item is ready.
     */
    public func add(item: AudioItem, playWhenReady: Bool? = nil) {
        handlePlayWhenReady(playWhenReady) {
            queue.add(item)
        }
    }

    /**
     Add items to the queue.

     - parameter items: The items to add to the queue.
     - parameter playWhenReady: Optional, whether to start playback when the item is ready.
     */
    public func add(items: [AudioItem], playWhenReady: Bool? = nil) {
        handlePlayWhenReady(playWhenReady) {
            queue.add(items)
        }
    }

    public func add(items: [AudioItem], at index: Int) throws {
        try queue.add(items, at: index)
        lastIndex = currentIndex
    }

    /**
     Step to the next item in the queue.
     */
    public func next() {
        let lastIndex = currentIndex
        let playbackWasActive = wrapper.playbackActive;
        _ = withChangeReason(.seek) { queue.next(wrap: repeatMode == .queue) }
        if (playbackWasActive && lastIndex != currentIndex || repeatMode == .queue) {
            event.playbackEnd.emit(data: .skippedToNext)
        }
    }

    /**
     Step to the previous item in the queue.
     */
    public func previous() {
        let lastIndex = currentIndex
        let playbackWasActive = wrapper.playbackActive;
        _ = withChangeReason(.seek) { queue.previous(wrap: repeatMode == .queue) }
        if (playbackWasActive && lastIndex != currentIndex || repeatMode == .queue) {
            event.playbackEnd.emit(data: .skippedToPrevious)
        }
    }

    /**
     Remove an item from the queue.

     - parameter index: The index of the item to remove.
     - throws: `AudioPlayerError.QueueError`
     */
    public func removeItem(at index: Int) throws {
        _ = try queue.removeItem(at: index)
        lastIndex = currentIndex
    }


    /**
     Jump to a certain item in the queue.

     - parameter index: The index of the item to jump to.
     - parameter playWhenReady: Optional, whether to start playback when the item is ready.
     - throws: `AudioPlayerError`
     */
    public func jumpToItem(atIndex index: Int, playWhenReady: Bool? = nil) throws {
        try handlePlayWhenReady(playWhenReady) {
            if (index == currentIndex) {
                seek(to: 0)
            } else {
                _ = try withChangeReason(.seek) { try queue.jump(to: index) }
            }
            event.playbackEnd.emit(data: .jumpedToIndex)
        }
    }

    /**
     Move an item in the queue from one position to another.

     - parameter fromIndex: The index of the item to move.
     - parameter toIndex: The index to move the item to.
     - throws: `AudioPlayerError.QueueError`
     */
    public func moveItem(fromIndex: Int, toIndex: Int) throws {
        try queue.moveItem(fromIndex: fromIndex, toIndex: toIndex)
        lastIndex = currentIndex
    }

    /**
     Remove all upcoming items, those returned by `next()`
     */
    public func removeUpcomingItems() {
        queue.removeUpcomingItems()
    }

    /**
     Remove all previous items, those returned by `previous()`
     */
    public func removePreviousItems() {
        queue.removePreviousItems()
        lastIndex = currentIndex
    }

    func replay() {
        seek(to: 0);
        play()
    }

    // MARK: - AVPlayerWrapperDelegate

    override func AVWrapperItemDidPlayToEndTime() {
        event.playbackEnd.emit(data: .playedUntilEnd)
        if (repeatMode == .track) {
            self.pause()
            let endedIndex = currentIndex
            let endedDuration = duration
            let endPosition = endedDuration.isFinite && endedDuration > 0 ? endedDuration : currentTime

            // quick workaround for race condition - schedule a call after 2 frames
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.016 * 2) { [weak self] in
                guard let self = self else { return }
                self.replay()
                // Emitted after `replay()` so that a listener reacting to
                // the loop (a sleep timer set to stop at the end of the
                // track pauses here) acts after playback restarted, not
                // before it is overridden by the replay. Skipped if the
                // queue moved on during the delay.
                if self.currentIndex == endedIndex {
                    self.emitRepeat(lastPosition: endPosition)
                }
            }
        } else if (repeatMode == .queue) {
            // A one-item queue wraps onto the item that just ended, which
            // replays it without a current-item change. Report that as a
            // loop, the same as `RepeatMode.track`.
            let loopsOntoItself = items.count == 1
            let endedDuration = duration
            let endPosition = endedDuration.isFinite && endedDuration > 0 ? endedDuration : currentTime
            _ = withChangeReason(.auto) { queue.next(wrap: true) }
            if loopsOntoItself && items.count == 1 {
                emitRepeat(lastPosition: endPosition)
            }
        } else if (currentIndex != items.count - 1) {
            _ = withChangeReason(.auto) { queue.next(wrap: false) }
        } else {
            wrapper.state = .ended
        }
    }

    /// [react-native-tapedeck] Reports a repeat-one loop as a
    /// current-item change: same item and index before and after, with
    /// `lastPosition` where the item ended.
    private func emitRepeat(lastPosition: Double) {
        let index: Int? = currentIndex == -1 ? nil : currentIndex
        event.currentItem.emit(
            data: (
                item: currentItem,
                index: index,
                lastItem: currentItem,
                lastIndex: index,
                lastPosition: lastPosition,
                reason: .repeatTrack
            )
        )
    }

    // MARK: - QueueManagerDelegate

    func onCurrentItemChanged() {
        let lastPosition = currentTime;
        // Consume the reason so a second change in the same operation (or
        // any later one) can't report it again.
        let reason = pendingChangeReason
        pendingChangeReason = .playlistChanged
        if let currentItem = currentItem {
            super.load(item: currentItem)
        } else {
            super.clear()
        }
        event.currentItem.emit(
            data: (
                item: currentItem,
                index: currentIndex == -1 ? nil : currentIndex,
                lastItem: lastItem,
                lastIndex: lastIndex == -1 ? nil : lastIndex,
                lastPosition: lastPosition,
                reason: reason
            )
        )
        lastItem = currentItem
        lastIndex = currentIndex
    }

    func onSkippedToSameCurrentItem() {
        guard wrapper.playbackActive else { return }
        if (wrapper.playWhenReady) {
            replay()
        } else {
            seek(to: 0)
        }
    }

    func onReceivedFirstItem() {
        try! queue.jump(to: 0)
    }
}
