//
//  AVPlayerWrapper.swift
//  SwiftAudio
//
//  Created by Jørgen Henrichsen on 06/03/2018.
//  Copyright © 2018 Jørgen Henrichsen. All rights reserved.
//

import Foundation
import AVFoundation
import MediaPlayer

public enum PlaybackEndedReason: String {
    case playedUntilEnd
    case playerStopped
    case skippedToNext
    case skippedToPrevious
    case jumpedToIndex
    case cleared
    case failed
}

class AVPlayerWrapper: AVPlayerWrapperProtocol {
    // MARK: - Properties
    
    internal var avPlayer = AVPlayer()
    private let playerObserver = AVPlayerObserver()
    internal let playerTimeObserver: AVPlayerTimeObserver
    private let playerItemNotificationObserver = AVPlayerItemNotificationObserver()
    private let playerItemObserver = AVPlayerItemObserver()
    fileprivate var timeToSeekToAfterLoading: TimeInterval?
    /// [react-native-tapedeck] The target of a seek the current item has
    /// not finished. An item swapped in for the same track takes it over.
    fileprivate var unfinishedSeek: TimeInterval?
    /// [react-native-tapedeck] True until the asset of a swapped-in item
    /// has loaded. AVPlayer drops a seek made before that.
    fileprivate var isLoadingSwappedItem = false
    /// [react-native-tapedeck] True from a stall until playback resumes.
    /// See `waitOutStall()`.
    private var isWaitingOutStall = false
    private var isStartingStallWait = false
    /// [react-native-tapedeck] Held while an item is loaded, swapped or
    /// torn down. Queue calls do that on the module queue, and loads finish
    /// and swaps happen on main.
    private let itemLock = NSRecursiveLock()
    private var asset: AVAsset? = nil
    /// [react-native-tapedeck] Asset whose metadata probe has been
    /// deferred until the item reports a finite duration. Cleared once
    /// the probe is issued, so it runs at most once per load. See the
    /// comment in `load()` for why the probe cannot happen eagerly.
    fileprivate var pendingMetadataAsset: AVURLAsset? = nil
    fileprivate var item: AVPlayerItem? = nil
    fileprivate var url: URL? = nil
    fileprivate var urlOptions: [String: Any]? = nil
    fileprivate let stateQueue = DispatchQueue(
        label: "AVPlayerWrapper.stateQueue",
        attributes: .concurrent
    )
    /// [react-native-tapedeck] Delivers state changes in the order the
    /// `stateQueue` barriers made them, but outside those barriers. The
    /// delegate reads the queue's current item under `QueueManager`'s lock,
    /// and a queue call can hold that lock while it waits in `state`'s
    /// getter for a pending barrier.
    fileprivate let stateCallbackQueue = DispatchQueue(
        label: "AVPlayerWrapper.stateCallbackQueue"
    )

    public init() {
        playerTimeObserver = AVPlayerTimeObserver(periodicObserverTimeInterval: timeEventFrequency.getTime())

        playerObserver.delegate = self
        playerTimeObserver.delegate = self
        playerItemNotificationObserver.delegate = self
        playerItemObserver.delegate = self

        setupAVPlayer();
    }
    
    // MARK: - AVPlayerWrapperProtocol

    fileprivate(set) var playbackError: AudioPlayerError.PlaybackError? = nil
    
    var _state: AVPlayerWrapperState = AVPlayerWrapperState.idle
    var state: AVPlayerWrapperState {
        get {
            var state: AVPlayerWrapperState!
            stateQueue.sync {
                state = _state
            }

            return state
        }
        set {
            stateQueue.async(flags: .barrier) { [weak self] in
                guard let self = self else { return }
                let currentState = self._state
                if (currentState != newValue) {
                    self._state = newValue
                    self.stateCallbackQueue.async { [weak self] in
                        self?.delegate?.AVWrapper(didChangeState: newValue)
                    }
                }
            }
        }
    }

    fileprivate(set) var lastPlayerTimeControlStatus: AVPlayer.TimeControlStatus = AVPlayer.TimeControlStatus.paused

    /**
     Whether AVPlayer should start playing automatically when the item is ready.
     */
    public var playWhenReady: Bool = false {
        didSet {
            if (playWhenReady == true && (state == .failed || state == .stopped)) {
                reload(startFromCurrentTime: state == .failed)
            }

            applyAVPlayerRate()
            
            if oldValue != playWhenReady {
                delegate?.AVWrapper(didChangePlayWhenReady: playWhenReady)
            }
        }
    }
    
    var currentItem: AVPlayerItem? {
        avPlayer.currentItem
    }

    var playbackActive: Bool {
        switch state {
        case .idle, .stopped, .ended, .failed:
            return false
        default: return true
        }
    }
    
    var currentTime: TimeInterval {
        let seconds = avPlayer.currentTime().seconds
        return seconds.isNaN ? 0 : seconds
    }
    
    var duration: TimeInterval {
        // [react-native-tapedeck] Reading an asset's duration before it has
        // loaded blocks the calling thread until the server answers, and
        // `getProgress()` calls this from the JS thread.
        if let asset = currentItem?.asset,
           asset.statusOfValue(forKey: "duration", error: nil) == .loaded,
           !asset.duration.seconds.isNaN {
            return asset.duration.seconds
        }
        else if let seconds = currentItem?.duration.seconds, !seconds.isNaN {
            return seconds
        }
        else if let seconds = currentItem?.seekableTimeRanges.last?.timeRangeValue.duration.seconds,
                !seconds.isNaN {
            return seconds
        }
        return 0.0
    }
    
    var bufferedPosition: TimeInterval {
        currentItem?.loadedTimeRanges.last?.timeRangeValue.end.seconds ?? 0
    }

    var reasonForWaitingToPlay: AVPlayer.WaitingReason? {
        avPlayer.reasonForWaitingToPlay
    }

    private var _rate: Float = 1.0;
    var rate: Float {
        get { _rate }
        set {
            _rate = newValue
            applyAVPlayerRate()
        }
    }

    weak var delegate: AVPlayerWrapperDelegate? = nil
    
    var bufferDuration: TimeInterval = 0

    var timeEventFrequency: TimeEventFrequency = .everySecond {
        didSet {
            playerTimeObserver.periodicObserverTimeInterval = timeEventFrequency.getTime()
        }
    }
    
    var volume: Float {
        get { avPlayer.volume }
        set { avPlayer.volume = newValue }
    }
    
    var isMuted: Bool {
        get { avPlayer.isMuted }
        set { avPlayer.isMuted = newValue }
    }

    var automaticallyWaitsToMinimizeStalling: Bool {
        get { avPlayer.automaticallyWaitsToMinimizeStalling }
        set {
            isWaitingOutStall = false
            avPlayer.automaticallyWaitsToMinimizeStalling = newValue
        }
    }
    
    func play() {
        // [react-native-tapedeck] After the queue ends, the item
        // sits at its end and a rate alone cannot play it. Restart it
        // from the start, as Android does.
        if (state == .ended) {
            seek(to: 0)
        }
        playWhenReady = true
    }
    
    func pause() {
        playWhenReady = false
    }
    
    func togglePlaying() {
        switch avPlayer.timeControlStatus {
        case .playing, .waitingToPlayAtSpecifiedRate:
            pause()
        case .paused:
            play()
        @unknown default:
            fatalError("Unknown AVPlayer.timeControlStatus")
        }
    }
    
    func stop() {
        state = .stopped
        clearCurrentItem()
        playWhenReady = false
        waitForStateCallbacks()
    }
    
    func seek(to seconds: TimeInterval) {
       // if the player is loading then we need to defer seeking until it's ready.
        itemLock.lock()
        let deferred = avPlayer.currentItem == nil || isLoadingSwappedItem
        if (deferred) {
            timeToSeekToAfterLoading = seconds
        }
        itemLock.unlock()
        if (!deferred) {
           let time = CMTimeMakeWithSeconds(seconds, preferredTimescale: 1000)
           unfinishedSeek = seconds
           avPlayer.seek(to: time, toleranceBefore: CMTime.zero, toleranceAfter: CMTime.zero) { (finished) in
             self.seekEnded(at: seconds, finished: finished)
             self.delegate?.AVWrapper(seekTo: Double(seconds), didFinish: finished)
         }
           leaveEndedState()
       }
     }

    func seek(by seconds: TimeInterval) {
        if let currentItem = avPlayer.currentItem, !isLoadingSwappedItem {
            let time = currentItem.currentTime().seconds + seconds
            unfinishedSeek = time
            avPlayer.seek(
                to: CMTimeMakeWithSeconds(time, preferredTimescale: 1000)
            ) { (finished) in
                  self.seekEnded(at: time, finished: finished)
                  self.delegate?.AVWrapper(seekTo: Double(time), didFinish: finished)
            }
            leaveEndedState()
        } else {
            if let timeToSeekToAfterLoading = timeToSeekToAfterLoading {
                self.timeToSeekToAfterLoading = timeToSeekToAfterLoading + seconds
            } else {
                timeToSeekToAfterLoading = seconds
            }
        }
    }
    
    private func seekEnded(at seconds: TimeInterval, finished: Bool) {
        if finished, unfinishedSeek == seconds {
            unfinishedSeek = nil
        }
    }

    /// [react-native-tapedeck] A seek moves an ended item off its
    /// end. Playback resumes from there when `playWhenReady` is set, as
    /// on Android, and otherwise the player waits paused.
    private func leaveEndedState() {
        guard state == .ended else { return }
        if (playWhenReady) {
            applyAVPlayerRate()
        } else {
            state = .paused
        }
    }

    private func playbackFailed(error: AudioPlayerError.PlaybackError) {
        state = .failed
        self.playbackError = error
        self.delegate?.AVWrapper(failedWithError: error)
    }

    /// One failure can reach the wrapper as the item's status, the
    /// failed-to-play-to-end notification and the player's status, so
    /// only the first is reported. A new load leaves the failed state.
    private func reportObservedFailure(_ error: Error?) {
        guard state != .failed else { return }
        playbackFailed(error: (error as NSError?)?.code == URLError.notConnectedToInternet.rawValue
            ? AudioPlayerError.PlaybackError.notConnectedToInternet
            : AudioPlayerError.PlaybackError.playbackFailed
        )
    }
    
    func load() {
        itemLock.lock()
        defer { itemLock.unlock() }
        if (state == .failed) {
            recreateAVPlayer()
        } else {
            clearCurrentItem()
        }
        if let url = url {
            let pendingAsset = AVURLAsset(url: url, options: urlOptions)
            asset = pendingAsset
            state = .loading
            
            // [react-native-tapedeck] iOS 26 live-stream freeze fix.
            //
            // Upstream requested the metadata keys here, immediately
            // before `playable`, on this same asset. AVAsset serializes
            // property loading, so `playable` queues behind the metadata
            // probe. For an indefinite-duration live stream (SHOUTcast /
            // Icecast) iOS 26's mediaserverd answers that probe only
            // after a ~20s timeout, which stalls audio start and blocks
            // the main thread hard enough for the watchdog to kill the
            // app (0x8BADF00D) if it is backgrounded meanwhile. Older
            // iOS answered instantly, which is why this surfaced only as
            // users updated.
            //
            // The probe is now deferred until the player item reports a
            // finite duration — see `loadMetadataIfNeeded()` and
            // `item(didUpdateDuration:)`. The item's *observed* duration
            // tells live and on-demand apart without touching the asset,
            // so files keep chapter/common-metadata delivery (just after
            // ready instead of before it) and live streams never issue
            // the probe at all. ICY timed metadata is unaffected: it
            // arrives via AVPlayerItemObserver, a separate path.
            //
            // Every earlier trigger point still delayed audio: requesting
            // the keys pre-`playable` queued `playable` behind them, and
            // requesting them at item creation queued the item's own
            // preparation behind the same probe.
            pendingMetadataAsset = pendingAsset

            // Load playable portion of the track and commence when ready
            let playableKeys = ["playable"]
            pendingAsset.loadValuesAsynchronously(forKeys: playableKeys, completionHandler: { [weak self] in
                guard let self = self else { return }
                
                DispatchQueue.main.async {
                    self.itemLock.lock()
                    defer { self.itemLock.unlock() }
                    if (pendingAsset != self.asset) { return; }
                    
                    for key in playableKeys {
                        var error: NSError?
                        let keyStatus = pendingAsset.statusOfValue(forKey: key, error: &error)
                        switch keyStatus {
                        case .failed:
                            self.playbackFailed(error: AudioPlayerError.PlaybackError.failedToLoadKeyValue)
                            return
                        case .cancelled, .loading, .unknown:
                            return
                        case .loaded:
                            break
                        default: break
                        }
                    }
                    
                    if (!pendingAsset.isPlayable) {
                        self.playbackFailed(error: AudioPlayerError.PlaybackError.itemWasUnplayable)
                        return;
                    }
                    
                    let item = AVPlayerItem(
                        asset: pendingAsset,
                        automaticallyLoadedAssetKeys: playableKeys
                    )
                    self.item = item;
                    item.preferredForwardBufferDuration = self.bufferDuration
                    self.avPlayer.replaceCurrentItem(with: item)
                    self.startObservingAVPlayer(item: item)
                    self.applyAVPlayerRate()
                    
                    if let initialTime = self.timeToSeekToAfterLoading {
                        self.timeToSeekToAfterLoading = nil
                        self.seek(to: initialTime)
                    }
                }
            })
        }
    }
    
    func load(from url: URL, playWhenReady: Bool, options: [String: Any]? = nil) {
        itemLock.lock()
        defer { itemLock.unlock() }
        // [react-native-tapedeck] A seek still waiting was meant for the
        // track this one replaces.
        timeToSeekToAfterLoading = nil
        self.playWhenReady = playWhenReady
        self.url = url
        self.urlOptions = options
        self.load()
    }
    
    func load(
        from url: URL,
        playWhenReady: Bool,
        initialTime: TimeInterval? = nil,
        options: [String : Any]? = nil
    ) {
        self.load(from: url, playWhenReady: playWhenReady, options: options)
        if let initialTime = initialTime {
            self.seek(to: initialTime)
        }
    }

    func load(
        from url: String,
        type: SourceType = .stream,
        playWhenReady: Bool = false,
        initialTime: TimeInterval? = nil,
        options: [String : Any]? = nil
    ) {
        if let itemUrl = type == .file
            ? URL(fileURLWithPath: url)
            : URL(string: url)
        {
            self.load(from: itemUrl, playWhenReady: playWhenReady, options: options)
            if let initialTime = initialTime {
                self.seek(to: initialTime)
            }
        } else {
            clearCurrentItem()
            playbackFailed(error: AudioPlayerError.PlaybackError.invalidSourceUrl(url))
        }
    }

    func unload() {
        itemLock.lock()
        clearCurrentItem()
        url = nil
        itemLock.unlock()
        state = .idle
        waitForStateCallbacks()
    }

    /// [react-native-tapedeck] Returns after the state changes made so
    /// far have reached the delegate: the barriers already submitted run
    /// first and queue their callbacks, and this then waits for those. The
    /// delegate takes `QueueManager`'s lock, so a caller must not hold that
    /// lock or run on `stateQueue` or `stateCallbackQueue`.
    private func waitForStateCallbacks() {
        stateQueue.sync {}
        stateCallbackQueue.sync {}
    }

    func reload(startFromCurrentTime: Bool) {
        var time : Double? = nil
        if (startFromCurrentTime) {
            if let currentItem = currentItem {
                if (!currentItem.duration.isIndefinite) {
                    time = currentItem.currentTime().seconds
                }
            }
        }
        load()
        if let time = time {
            seek(to: time)
        }
    }

    /// [react-native-tapedeck] Plays `item` in place of the item being
    /// loaded or played, the way the cold-load completion installs its own
    /// item. The cache and preload controllers swap items in out of band.
    /// A seek the track is still waiting for carries over to `item`, which
    /// otherwise starts at `position`.
    ///
    /// Returns false, and changes nothing, when the track at `url` is no
    /// longer loaded: a skip can come between the event a controller
    /// reacts to and this call.
    @discardableResult
    func replaceCurrentItem(with item: AVPlayerItem, for url: URL, at position: TimeInterval? = nil) -> Bool {
        itemLock.lock()
        defer { itemLock.unlock() }
        guard asset != nil, self.url?.absoluteString == url.absoluteString else { return false }
        timeToSeekToAfterLoading = timeToSeekToAfterLoading ?? unfinishedSeek ?? position
        unfinishedSeek = nil
        isLoadingSwappedItem = true
        stopObservingAVPlayerItem()
        asset?.cancelLoading()
        // A cold-load completion already queued compares against `asset`
        // and bails. The deferred probe targets the cancelled cold asset.
        asset = item.asset
        pendingMetadataAsset = nil
        self.item = item
        avPlayer.replaceCurrentItem(with: item)
        startObservingAVPlayer(item: item)
        applyAVPlayerRate()

        // The cold load reports an asset that fails to load, and this
        // item skipped it. Without the check, a swapped-in asset that
        // fails (an HTTP error behind the cache) leaves the player
        // buffering with no error.
        let swappedAsset = item.asset
        swappedAsset.loadValuesAsynchronously(forKeys: ["playable"]) { [weak self] in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.itemLock.lock()
                defer { self.itemLock.unlock() }
                guard self.asset === swappedAsset else { return }
                self.isLoadingSwappedItem = false
                // The item's own status may have reported this failure first.
                guard self.state != .failed else { return }
                var error: NSError?
                if swappedAsset.statusOfValue(forKey: "playable", error: &error) == .failed {
                    self.playbackFailed(error: AudioPlayerError.PlaybackError.failedToLoadKeyValue)
                } else if let startTime = self.timeToSeekToAfterLoading {
                    self.timeToSeekToAfterLoading = nil
                    self.seek(to: startTime)
                }
            }
        }
        return true
    }

    // MARK: - Util

    private func clearCurrentItem() {
        itemLock.lock()
        defer { itemLock.unlock() }
        // [react-native-tapedeck] Drop any deferred probe so a
        // torn-down load can't leave a stale asset retained, or fire a
        // probe for an item that is no longer current.
        pendingMetadataAsset = nil
        unfinishedSeek = nil
        isLoadingSwappedItem = false
        guard let asset = asset else { return }
        stopObservingAVPlayerItem()

        asset.cancelLoading()
        self.asset = nil

        avPlayer.replaceCurrentItem(with: nil)
    }

    /// [react-native-tapedeck] Issue the deferred metadata probe.
    ///
    /// Body is unchanged from the block that used to run inline in
    /// `load()`; only the trigger point moved. Runs at most once per
    /// load, and bails if the asset is no longer the current one.
    fileprivate func loadMetadataIfNeeded() {
        guard let pendingAsset = pendingMetadataAsset else { return }
        pendingMetadataAsset = nil

        let metdataKeys = ["commonMetadata", "availableChapterLocales", "availableMetadataFormats"]
        pendingAsset.loadValuesAsynchronously(forKeys: metdataKeys, completionHandler: { [weak self] in
            guard let self = self else { return }
            if (pendingAsset != self.asset) { return; }

            let commonData = pendingAsset.commonMetadata
            if (!commonData.isEmpty) {
                self.delegate?.AVWrapper(didReceiveCommonMetadata: commonData)
            }

            if pendingAsset.availableChapterLocales.count > 0 {
                for locale in pendingAsset.availableChapterLocales {
                    let chapters = pendingAsset.chapterMetadataGroups(withTitleLocale: locale, containingItemsWithCommonKeys: nil)
                    self.delegate?.AVWrapper(didReceiveChapterMetadata: chapters)
                }
            } else {
                for format in pendingAsset.availableMetadataFormats {
                    let timeRange = CMTimeRange(start: CMTime(seconds: 0, preferredTimescale: 1000), end: pendingAsset.duration)
                    let group = AVTimedMetadataGroup(items: pendingAsset.metadata(forFormat: format), timeRange: timeRange)
                    self.delegate?.AVWrapper(didReceiveTimedMetadata: [group])
                }
            }
        })
    }
    
    private func startObservingAVPlayer(item: AVPlayerItem) {
        playerItemObserver.startObserving(item: item)
        playerItemNotificationObserver.startObserving(item: item)
    }

    private func stopObservingAVPlayerItem() {
        playerItemObserver.stopObservingCurrentItem()
        playerItemNotificationObserver.stopObservingCurrentItem()
    }
    
    private func recreateAVPlayer() {
        playbackError = nil
        playerTimeObserver.unregisterForBoundaryTimeEvents()
        playerTimeObserver.unregisterForPeriodicEvents()
        playerObserver.stopObserving()
        stopObservingAVPlayerItem()
        clearCurrentItem()

        avPlayer = AVPlayer();
        setupAVPlayer()

        delegate?.AVWrapperDidRecreateAVPlayer()
    }
    
    private func setupAVPlayer() {
        // disabled since we're not making use of video playback
        avPlayer.allowsExternalPlayback = false;

        playerObserver.player = avPlayer
        playerObserver.startObserving()

        playerTimeObserver.player = avPlayer
        playerTimeObserver.registerForBoundaryTimeEvents()
        playerTimeObserver.registerForPeriodicTimeEvents()

        applyAVPlayerRate()
    }
    
    private func applyAVPlayerRate() {
        avPlayer.rate = playWhenReady ? _rate : 0
    }

    /// [react-native-tapedeck] Without
    /// `automaticallyWaitsToMinimizeStalling`, AVPlayer sets its rate to 0
    /// when it runs out of audio and never resumes. Let it wait until it
    /// can play on. A pause from outside still pauses it during the wait.
    private func waitOutStall() {
        guard playWhenReady, !avPlayer.automaticallyWaitsToMinimizeStalling else { return }
        isWaitingOutStall = true
        // Turning the wait on reports the paused status of the stall.
        isStartingStallWait = true
        avPlayer.automaticallyWaitsToMinimizeStalling = true
        applyAVPlayerRate()
        isStartingStallWait = false
    }

    private func endStallWait() {
        guard isWaitingOutStall else { return }
        // Cleared first, because the change reports the status again.
        isWaitingOutStall = false
        avPlayer.automaticallyWaitsToMinimizeStalling = false
    }
}

extension AVPlayerWrapper: AVPlayerObserverDelegate {
    
    // MARK: - AVPlayerObserverDelegate
    
    func player(didChangeTimeControlStatus status: AVPlayer.TimeControlStatus) {
        switch status {
        case .paused:
            // [react-native-tapedeck] The paused status of a stall can
            // arrive after the player was told to play on.
            if isStartingStallWait || (isWaitingOutStall && avPlayer.rate != 0) { return }
            let state = self.state
            if self.asset == nil && state != .stopped {
                self.state = .idle
            } else if (state != .failed && state != .stopped && state != .ended) {
                // [react-native-tapedeck] An ended item pauses at its
                // end, which can fall short of the asset's estimated
                // duration. That is not an external pause, and only
                // play(), a seek, load or stop leave the ended state.
                //
                // Playback may have become paused externally for example due to a bluetooth device disconnecting:
                if (self.playWhenReady) {
                    // Only if we are not on the boundaries of the track, otherwise itemDidPlayToEndTime will handle it instead.
                    if (self.currentTime > 0 && self.currentTime < self.duration) {
                        self.playWhenReady = false;
                    }
                } else {
                    self.state = .paused
                }
            }
        case .waitingToPlayAtSpecifiedRate:
            if self.asset != nil {
                self.state = .buffering
            }
        case .playing:
            if self.asset != nil {
                self.state = .playing
            }
            endStallWait()
        @unknown default:
            break
        }
    }
    
    func player(statusDidChange status: AVPlayer.Status) {
        if (status == .failed) {
            reportObservedFailure(avPlayer.error)
        }
    }
}

extension AVPlayerWrapper: AVPlayerTimeObserverDelegate {
    
    // MARK: - AVPlayerTimeObserverDelegate
    
    func audioDidStart() {
        if asset != nil {
            state = .playing
        }
    }
    
    func timeEvent(time: CMTime) {
        delegate?.AVWrapper(secondsElapsed: time.seconds)
    }
    
}

extension AVPlayerWrapper: AVPlayerItemNotificationObserverDelegate {
    // MARK: - AVPlayerItemNotificationObserverDelegate

    func itemFailedToPlayToEndTime(error: Error?) {
        reportObservedFailure(error)
    }
    
    func itemPlaybackStalled() {
        waitOutStall()
        delegate?.AVWrapperItemPlaybackStalled()
    }
    
    func itemDidPlayToEndTime() {
        delegate?.AVWrapperItemDidPlayToEndTime()
    }
    
}

extension AVPlayerWrapper: AVPlayerItemObserverDelegate {
    // MARK: - AVPlayerItemObserverDelegate

    func item(didFailWithError error: Error?) {
        reportObservedFailure(error)
    }

    func item(didUpdatePlaybackLikelyToKeepUp playbackLikelyToKeepUp: Bool) {
        // [react-native-tapedeck] The item can report this after it
        // plays to its end, which must not move an ended player to ready.
        if (playbackLikelyToKeepUp && state != .playing && state != .ended) {
            state = .ready
        }
    }
        
    func item(didUpdateDuration duration: Double) {
        // [react-native-tapedeck] Gate the deferred metadata probe
        // on the *item's own* duration, not on the `duration` argument.
        //
        // This callback has two drivers: KVO on `AVPlayerItem.duration`
        // (indefinite for live) and KVO on `loadedTimeRanges`, which
        // reports the duration of the buffered window — a finite value
        // even for a live stream. Trusting the argument would therefore
        // fire the probe for live streams as soon as they buffered,
        // exactly the case this fix exists to avoid.
        //
        // `AVPlayerItem.duration` is the cheap, already-published value
        // AVPlayer maintains; reading it does not probe the asset. (Note
        // it is deliberately NOT `currentItem.asset.duration` — that
        // *is* the expensive property.) It stays `.indefinite` for live
        // streams and becomes finite for on-demand assets.
        if let itemDuration = currentItem?.duration,
           !itemDuration.isIndefinite,
           itemDuration.isValid,
           itemDuration.seconds.isFinite,
           itemDuration.seconds > 0 {
            loadMetadataIfNeeded()
        }
        delegate?.AVWrapper(didUpdateDuration: duration)
    }
    
    func item(didReceiveTimedMetadata metadata: [AVTimedMetadataGroup]) {
        delegate?.AVWrapper(didReceiveTimedMetadata: metadata)
    }
}
