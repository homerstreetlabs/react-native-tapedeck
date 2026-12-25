// TrackPlayer.swift
// Modified 2026-05-08 for react-native-tapedeck: add sleep timer (duration + endOfTrack) with x² fade,
// Preloading API (B3) — cellularPreload option, preloadNext/cancelPreload methods, Preloader integration,
// presentAirPlayPicker bridge method (B2), and extend `supportedEvents` to include cast-* (C3),
// browse-children-requested (D1a / D2a), and remote-play-id (CarPlay / Android Auto play-from-id) so the
// Obj-C bridge can emit them. Browse-tree TurboModule plumbing itself lives in TrackPlayer.mm.
// Modified 2026-05-09 for react-native-tapedeck: add synchronous variants of
// `getPlayWhenReady` and `getActiveTrackIndex` (A.1.a). Both answer from the
// QueuedAudioPlayer Swift property held on this module; no AVPlayer dispatch.
// Modified 2026-05-10 for react-native-tapedeck: install
// `PreloadSwapInController` alongside the `QueuedAudioPlayer` so the
// preloader's warm `AVPlayerItem`s swap in on queue advance (B3
// follow-up). Composition rather than subclass — `QueuedAudioPlayer` is
// not `open`. No public API change.
// Modified 2026-05-10 for react-native-tapedeck: install
// `CachePlaybackController` so `AudioCache` is actually consulted on
// playback (C1 follow-up). The controller is a no-op when the cache is
// disabled, preserving identical behaviour for apps that never call
// `configureAudioCache`.
import Foundation
import MediaPlayer
import React

@objc(NativeTrackPlayerImpl)
public class NativeTrackPlayerImpl: NSObject, AudioSessionControllerDelegate {
    // Add property for the Objective-C bridge
    @objc public weak var delegate: NativeTrackPlayerImplDelegate? = nil

    // @objc
    // func constantsToExport() -> [String: Any]! {
    //   return ["someKey": "someValue"]
    // }

    // MARK: - Attributes

    private var hasInitialized = false
    private let player = QueuedAudioPlayer()
    private let audioSessionController = AudioSessionController.shared
    private var shouldEmitProgressEvent: Bool = false
    /// The position last reported by `PlaybackProgressUpdated`, and whether
    /// that was the final report before a paused or ended state. State and
    /// time events arrive on different queues, so both need the lock.
    private var lastProgressPosition: Double?
    private var reportedFinalProgress = false
    private let progressLock = NSLock()
    private var shouldResumePlaybackAfterInterruptionEnds: Bool = false
    // Default on — apps opt out via `updateOptions({ mergeStreamMetadata: false })`.
    // When false the raw `MetadataCommonReceived` event still fires;
    // we just skip the active-item mutation, the `Metadata.update`
    // push to MPNowPlayingInfoCenter, and the merged
    // `MediaMetadataChanged` event.
    private var mergeStreamMetadata: Bool = true

    /// When true, MPRemoteCommandCenter `nextTrackCommand` /
    /// `previousTrackCommand` (which AirPods double-press / triple-press
    /// route to) seek by `forwardJumpInterval` / `backwardJumpInterval`
    /// instead of emitting `RemoteNext` / `RemotePrevious`. Toggled
    /// from JS via `UpdateOptions.iosNextPreviousCommandsSkip`.
    /// Default `false` — the right behaviour for music / queue-driven
    /// apps. Podcast and audiobook apps will want to flip this so the
    /// gesture jumps within the current episode.
    private var iosNextPreviousCommandsSkip: Bool = false

    /// When true, resuming playback on a live item snaps it to the live
    /// edge first, so a paused radio station catches up to what's on air
    /// instead of replaying buffered audio. Set from JS via
    /// `PlayerOptions.liveResumeBehavior = 'live-edge'`. Default false
    /// ('position') — resume where playback left off.
    private var resumeLiveAtEdge: Bool = false

    private var forwardJumpInterval: NSNumber? = nil;
    private var backwardJumpInterval: NSNumber? = nil;

    /// The `remote-*` events JS has a listener for. Written on the module
    /// queue, read by the remote command handlers on main.
    private var handledRemoteEvents: Set<String> = []
    private let handledRemoteEventsLock = NSLock()
    private let pendingListenerTask = PendingListenerTask()

    private var sessionCategory: AVAudioSession.Category = .playback
    private var sessionCategoryMode: AVAudioSession.Mode = .default
    private var sessionCategoryPolicy: AVAudioSession.RouteSharingPolicy = .default
    private var sessionCategoryOptions: AVAudioSession.CategoryOptions = []

    // MARK: - Sleep Timer State
    private enum SleepTimerKind {
        case duration(ms: Int, fadeMs: Int)
        case endOfTrack(tracksRemaining: Int, fadeMs: Int)
    }
    private var sleepTimerKind: SleepTimerKind? = nil
    private var sleepTimerArmedAt: Date? = nil
    // For duration timers, when the timer should expire (ms since arm).
    private var sleepTimerDurationMs: Int = 0
    // Volume to restore when the timer is cancelled or replaced.
    private var sleepTimerOriginalVolume: Float = 1.0
    // Tracks already started since arming (for endOfTrack countdown).
    private var sleepTimerTracksElapsed: Int = 0
    // GCD timers
    private var sleepTimerCountdown: DispatchSourceTimer? = nil
    private var sleepTimerTick: DispatchSourceTimer? = nil
    private var sleepTimerFader: DispatchSourceTimer? = nil
    private var sleepTimerFadeStartedAt: Date? = nil
    private var sleepTimerIsFading: Bool = false
    private let sleepTimerQueue = DispatchQueue(label: "com.homerstreetlabs.tapedeck.sleeptimer")

    // MARK: - Preloading (B3)
    private let preloader = Preloader()
    // B3 follow-up: composition controller that listens to the queued
    // player's `event.currentItem` and swaps a warm `AVPlayerItem` from
    // the preloader into the underlying `AVPlayer` on queue advance.
    // Held here so its listener registration outlives any single load.
    // Behaves as a no-op for apps that don't call `preloadNext`.
    private var preloadSwapInController: PreloadSwapInController? = nil

    // C1 follow-up: composition controller that wires `AudioCache.shared`
    // into the playback path by swapping in a cache-fronted
    // `AVPlayerItem` on track change. No-op when the cache is disabled.
    private var cachePlaybackController: CachePlaybackController? = nil

    // MARK: - Lifecycle Methods

    public override init() {
        super.init()
        audioSessionController.delegate = self
        // Bridge preloader -> RN event emitter.
        preloader.emitter = { [weak self] event, body in
            self?.delegate?.sendEvent(name: event, body: body)
        }
        // B3 follow-up: install the swap-in controller on the queued
        // player. The controller listens for queue advances and replaces
        // the underlying `AVPlayer.currentItem` with a warm
        // `AVPlayerItem` from the preloader when one exists.
        preloadSwapInController = PreloadSwapInController(player: player, preloader: preloader)
        // C1 follow-up: install the cache-playback controller after the
        // preload swap-in so they layer correctly when both fire on the
        // same currentItem change (preload swap-in runs first; cache
        // controller sees the warm item is already cache-fronted and
        // bails).
        cachePlaybackController = CachePlaybackController(player: player, cache: AudioCache.shared)
        player.playWhenReady = false;
        player.event.receiveChapterMetadata.addListener(self, handleAudioPlayerChapterMetadataReceived)
        player.event.receiveTimedMetadata.addListener(self, handleAudioPlayerTimedMetadataReceived)
        player.event.receiveCommonMetadata.addListener(self, handleAudioPlayerCommonMetadataReceived)
        player.event.stateChange.addListener(self, handleAudioPlayerStateChange)
        player.event.fail.addListener(self, handleAudioPlayerFailed)
        player.event.currentItem.addListener(self, handleAudioPlayerCurrentItemChange)
        player.event.secondElapse.addListener(self, handleAudioPlayerSecondElapse)
        player.event.playWhenReadyChange.addListener(self, handlePlayWhenReadyChange)
        // Wire the shared audio-route monitor so route changes fire the
        // `audio-route-changed` JS event. The monitor itself initialises
        // on first access; reading `.shared` here forces its
        // notification subscription before the first emit.
        AudioRouteMonitor.shared.onRouteChanged = { [weak self] payload in
            self?.delegate?.sendEvent(
                name: EventType.AudioRouteChanged.rawValue,
                body: payload
            )
        }
    }

    deinit {
        reset(resolve: { _ in }, reject: { _, _, _  in })
        // The command center is process-wide and outlives this module (a
        // JS reload deallocates it and builds a new one). Drop the targets
        // this player registered so the next player's setup doesn't stack
        // a second set on top of handlers that point at a dead instance.
        player.remoteCommandController.removeAllTargets()
    }

    // MARK: - RCTEventEmitter
    private func emit(event: EventType, body: Any? = nil) {
        delegate?.sendEvent(name: event.rawValue, body: body as Any)
    }

    // MARK: - AudioSessionControllerDelegate

    public func handleInterruption(type: InterruptionType) {
        switch type {
        case .began:
            // Interruption began, take appropriate actions (save state, update user interface)
            emit(event: EventType.RemoteDuck, body: [
                "paused": true
            ])
        case let .ended(shouldResume):
            if shouldResume {
                if (shouldResumePlaybackAfterInterruptionEnds) {
                    player.play()
                }
                // Interruption Ended - playback should resume
                emit(event: EventType.RemoteDuck, body: [
                    "paused": false
                ])
            } else {
                // Interruption Ended - playback should NOT resume
                emit(event: EventType.RemoteDuck, body: [
                    "paused": true,
                    "permanent": true
                ])
            }
        }
    }

    // MARK: - Remote commands

    private enum RemoteCommand {
        case play, pause, stop, next, previous
        case seek(to: Double)
        case jumpForward(Double)
        case jumpBackward(Double)

        var event: EventType {
            switch self {
            case .play: return .RemotePlay
            case .pause: return .RemotePause
            case .stop: return .RemoteStop
            case .next: return .RemoteNext
            case .previous: return .RemotePrevious
            case .seek: return .RemoteSeek
            case .jumpForward: return .RemoteJumpForward
            case .jumpBackward: return .RemoteJumpBackward
            }
        }

        var body: [String: Any]? {
            switch self {
            case .seek(let position): return ["position": position]
            case .jumpForward(let interval), .jumpBackward(let interval): return ["interval": interval]
            default: return nil
            }
        }
    }

    /// Emits the command's event when JS listens for it, and otherwise
    /// carries the command out, so it works before JS has started and in
    /// an app with no listener for it.
    private func handleRemote(_ command: RemoteCommand) -> MPRemoteCommandHandlerStatus {
        handledRemoteEventsLock.lock()
        let jsHandles = handledRemoteEvents.contains(command.event.rawValue)
        handledRemoteEventsLock.unlock()
        if jsHandles {
            emit(event: command.event, body: command.body)
            return MPRemoteCommandHandlerStatus.success
        }
        switch command {
        case .play:
            if !startPlayback() { return MPRemoteCommandHandlerStatus.noActionableNowPlayingItem }
        case .pause: player.pause()
        case .stop: player.stop()
        case .next: player.next()
        case .previous: player.previous()
        case .seek(let position): player.seek(to: position)
        case .jumpForward(let interval): player.seek(by: interval)
        case .jumpBackward(let interval): player.seek(by: -interval)
        }
        return MPRemoteCommandHandlerStatus.success
    }

    /// Like the play/pause button iOS shows: play when playback is not
    /// requested, or when there is nothing playing to pause (stopped,
    /// ended, failed or empty).
    private var toggleStartsPlayback: Bool {
        if !player.playWhenReady { return true }
        switch player.playerState {
        case .idle, .stopped, .ended, .failed: return true
        default: return false
        }
    }

    @objc
    public func setHandledRemoteEvents(_ eventNames: [String]) {
        handledRemoteEventsLock.lock()
        handledRemoteEvents = Set(eventNames)
        handledRemoteEventsLock.unlock()
    }

    @objc
    public func setListenerPending(_ pending: Bool) {
        pendingListenerTask.setPending(pending)
    }

    /// The module is torn down, for example by a JS reload, and the JS
    /// listeners go with it. Until this instance is released its commands
    /// act on its own player instead of emitting into the old runtime.
    @objc
    public func invalidate() {
        setHandledRemoteEvents([])
        pendingListenerTask.setPending(false)
    }

    // MARK: - Bridged Methods

    private func rejectWhenNotInitialized(reject: RCTPromiseRejectBlock) -> Bool {
        let rejected = !hasInitialized;
        if (rejected) {
            reject("player_not_initialized", "The player is not initialized. Call setupPlayer first.", nil)
        }
        return rejected;
    }

    private func rejectWhenTrackIndexOutOfBounds(
        index: Int,
        min: Int? = nil,
        max : Int? = nil,
        message : String? = "The track index is out of bounds",
        reject: RCTPromiseRejectBlock
    ) -> Bool {
        let rejected = index < (min ?? 0) || index > (max ?? player.items.count - 1);
        if (rejected) {
            reject("index_out_of_bounds", message, nil)
        }
        return rejected
    }

    @objc(setupPlayer:resolver:rejecter:)
    public func setupPlayer(config: [String: Any], resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if hasInitialized {
            resolve(NSNull())
            return
        }

        // configure buffer size
        if let bufferDuration = config["minBuffer"] as? TimeInterval {
            player.bufferDuration = bufferDuration
        }

        if let autoHandleInterruptions = config["autoHandleInterruptions"] as? Bool {
            self.shouldResumePlaybackAfterInterruptionEnds = autoHandleInterruptions
        }

        // Preloading: opt-in for metered networks. Default false — see
        // PlayerOptions.cellularPreload doc comments for App Store rationale.
        if let cellularPreload = config["cellularPreload"] as? Bool {
            preloader.cellularPreload = cellularPreload
        }

        // Live resume behaviour: 'position' (default) or 'live-edge'.
        if let liveResume = config["liveResumeBehavior"] as? String {
            resumeLiveAtEdge = (liveResume == "live-edge")
        }

        // configure wether control center metdata should auto update
        player.automaticallyUpdateNowPlayingInfo = config["autoUpdateMetadata"] as? Bool ?? true

        // configure audio session - category, options & mode
        if
            let sessionCategoryStr = config["iosCategory"] as? String,
            let mappedCategory = SessionCategory(rawValue: sessionCategoryStr) {
            sessionCategory = mappedCategory.mapConfigToAVAudioSessionCategory()
        }

        if
            let sessionCategoryModeStr = config["iosCategoryMode"] as? String,
            let mappedCategoryMode = SessionCategoryMode(rawValue: sessionCategoryModeStr) {
            sessionCategoryMode = mappedCategoryMode.mapConfigToAVAudioSessionCategoryMode()
        }

        if
            let sessionCategoryPolicyStr = config["iosCategoryPolicy"] as? String,
            let mappedCategoryPolicy = SessionCategoryPolicy(rawValue: sessionCategoryPolicyStr) {
            sessionCategoryPolicy = mappedCategoryPolicy.mapConfigToAVAudioSessionCategoryPolicy()
        }

        let sessionCategoryOptsStr = config["iosCategoryOptions"] as? [String]
        let mappedCategoryOpts = sessionCategoryOptsStr?.compactMap { SessionCategoryOptions(rawValue: $0)?.mapConfigToAVAudioSessionCategoryOptions() } ?? []
        sessionCategoryOptions = AVAudioSession.CategoryOptions(mappedCategoryOpts)

        configureAudioSession()

        // setup event listeners
        player.remoteCommandController.handleChangePlaybackPositionCommand = { [weak self] event in
            guard let self = self, let event = event as? MPChangePlaybackPositionCommandEvent else {
                return MPRemoteCommandHandlerStatus.commandFailed
            }
            return self.handleRemote(.seek(to: event.positionTime))
        }

        player.remoteCommandController.handleNextTrackCommand = { [weak self] _ in
            guard let self = self else { return MPRemoteCommandHandlerStatus.commandFailed }
            // Podcast / audiobook apps opt into this via
            // `iosNextPreviousCommandsSkip` so AirPods double-press
            // jumps within the current episode rather than switching
            // tracks. Music apps leave the default behaviour.
            if (self.iosNextPreviousCommandsSkip) {
                return self.handleRemote(.jumpForward((self.forwardJumpInterval ?? 30).doubleValue))
            }
            return self.handleRemote(.next)
        }

        player.remoteCommandController.handlePauseCommand = { [weak self] _ in
            self?.handleRemote(.pause) ?? MPRemoteCommandHandlerStatus.commandFailed
        }

        player.remoteCommandController.handlePlayCommand = { [weak self] _ in
            self?.handleRemote(.play) ?? MPRemoteCommandHandlerStatus.commandFailed
        }

        player.remoteCommandController.handlePreviousTrackCommand = { [weak self] _ in
            guard let self = self else { return MPRemoteCommandHandlerStatus.commandFailed }
            if (self.iosNextPreviousCommandsSkip) {
                return self.handleRemote(.jumpBackward((self.backwardJumpInterval ?? 15).doubleValue))
            }
            return self.handleRemote(.previous)
        }

        player.remoteCommandController.handleSkipBackwardCommand = { [weak self] event in
            guard let self = self,
                  let command = event.command as? MPSkipIntervalCommand,
                  let interval = command.preferredIntervals.first else {
                return MPRemoteCommandHandlerStatus.commandFailed
            }
            return self.handleRemote(.jumpBackward(interval.doubleValue))
        }

        player.remoteCommandController.handleSkipForwardCommand = { [weak self] event in
            guard let self = self,
                  let command = event.command as? MPSkipIntervalCommand,
                  let interval = command.preferredIntervals.first else {
                return MPRemoteCommandHandlerStatus.commandFailed
            }
            return self.handleRemote(.jumpForward(interval.doubleValue))
        }

        player.remoteCommandController.handleStopCommand = { [weak self] _ in
            self?.handleRemote(.stop) ?? MPRemoteCommandHandlerStatus.commandFailed
        }

        player.remoteCommandController.handleTogglePlayPauseCommand = { [weak self] _ in
            guard let self = self else { return MPRemoteCommandHandlerStatus.commandFailed }
            return self.handleRemote(self.toggleStartsPlayback ? .play : .pause)
        }

        player.remoteCommandController.handleLikeCommand = { [weak self] _ in
            self?.emit(event: EventType.RemoteLike)
            return MPRemoteCommandHandlerStatus.success
        }

        player.remoteCommandController.handleDislikeCommand = { [weak self] _ in
            self?.emit(event: EventType.RemoteDislike)
            return MPRemoteCommandHandlerStatus.success
        }

        player.remoteCommandController.handleBookmarkCommand = { [weak self] _ in
            self?.emit(event: EventType.RemoteBookmark)
            return MPRemoteCommandHandlerStatus.success
        }

        hasInitialized = true
        resolve(NSNull())
    }


    private func configureAudioSession() {

        // deactivate the session when there is no current item to be played
        if (player.currentItem == nil) {
            try? audioSessionController.deactivateSession()
            return
        }

        // activate the audio session when there is an item to be played
        // and the player has been configured to start when it is ready loading.
        //
        // IMPORTANT: set the category BEFORE activating the session. iOS
        // activates an inactive session under the previously-set
        // category, which defaults to `.soloAmbient` — a non-playback
        // category that doesn't bind to the system remote-command center,
        // so the lock-screen / Control Center / AirPods controls go dead
        // until the user re-triggers playback (the infamous
        // "first-play no lock-screen controls" bug). Setting the
        // category first guarantees the session activates in `.playback`
        // (or whatever the host app configured).
        if (player.playWhenReady) {
            if #available(iOS 11.0, *) {
                try? AVAudioSession.sharedInstance().setCategory(sessionCategory, mode: sessionCategoryMode, policy: sessionCategoryPolicy, options: sessionCategoryOptions)
            } else {
                try? AVAudioSession.sharedInstance().setCategory(sessionCategory, mode: sessionCategoryMode, options: sessionCategoryOptions)
            }
            try? audioSessionController.activateSession()
        }
    }

    @objc(isServiceRunning:rejecter:)
    public func isServiceRunning(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        resolve(hasInitialized)
    }

    @objc(updateOptions:resolver:rejecter:)
    public func update(options: [String: Any], resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        var capabilitiesStr = options["capabilities"] as? [String] ?? []
        if (capabilitiesStr.contains("play") && capabilitiesStr.contains("pause")) {
            capabilitiesStr.append("togglePlayPause");
        }

        forwardJumpInterval = options["forwardJumpInterval"] as? NSNumber ?? forwardJumpInterval
        backwardJumpInterval = options["backwardJumpInterval"] as? NSNumber ?? backwardJumpInterval

        player.remoteCommands = capabilitiesStr
            .compactMap { Capability(rawValue: $0) }
            .map { capability in
                capability.mapToPlayerCommand(
                    forwardJumpInterval: forwardJumpInterval,
                    backwardJumpInterval: backwardJumpInterval,
                    likeOptions: options["likeOptions"] as? [String: Any],
                    dislikeOptions: options["dislikeOptions"] as? [String: Any],
                    bookmarkOptions: options["bookmarkOptions"] as? [String: Any]
                )
            }

        configureProgressUpdateEvent(
            interval: ((options["progressUpdateEventInterval"] as? NSNumber) ?? 0).doubleValue
        )

        if let merge = options["mergeStreamMetadata"] as? Bool {
            mergeStreamMetadata = merge
        }

        if let skipFlag = options["iosNextPreviousCommandsSkip"] as? Bool {
            iosNextPreviousCommandsSkip = skipFlag
        }

        resolve(NSNull())
    }

    private func configureProgressUpdateEvent(interval: Double) {
        shouldEmitProgressEvent = interval > 0
        self.player.timeEventFrequency = shouldEmitProgressEvent
            ? .custom(time: CMTime(seconds: interval, preferredTimescale: 1000))
            : .everySecond
    }

    @objc
    public func add(
        trackDicts: [[String: Any]],
        before trackIndex: NSNumber,
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        // -1 means no index was passed and therefore should be inserted at the end.
        let index = trackIndex.intValue == -1 ? player.items.count : trackIndex.intValue;
        if (rejectWhenNotInitialized(reject: reject)) { return }
        if (rejectWhenTrackIndexOutOfBounds(
            index: index,
            max: player.items.count,
            reject: reject
        )) { return }

        var tracks = [Track]()
        for trackDict in trackDicts {
            guard let track = Track(dictionary: trackDict) else {
                reject("invalid_track_object", "Track is missing a required key", nil)
                return
            }

            tracks.append(track)
        }

        try? player.add(
            items: tracks,
            at: index
        )
        resolve(index)
    }

    @objc
    public func load(
        trackDict: [String: Any],
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        guard let track = Track(dictionary: trackDict) else {
            reject("invalid_track_object", "Track is missing a required key", nil)
            return
        }

        player.load(item: track)
        resolve(player.currentIndex)
    }

    @objc
    public func remove(tracks indexes: [Int], resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        for index in indexes {
            if (rejectWhenTrackIndexOutOfBounds(index: index, message: "One or more of the indexes were out of bounds.", reject: reject)) {
                return
            }
        }

        // Sort the indexes in descending order so we can safely remove them one by one
        // without having the next index possibly newly pointing to another item than intended.
        // A repeated index counts once, or it would remove the item that moved into its place:
        for index in Set(indexes).sorted().reversed() {
            try? player.removeItem(at: index)
        }

        resolve(NSNull())
    }

    @objc
    public func move(
        fromIndex: Int,
        toIndex: Int,
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        if (rejectWhenTrackIndexOutOfBounds(
            index: fromIndex,
            message: "The fromIndex is out of bounds",
            reject: reject)
        ) { return }
        if (rejectWhenTrackIndexOutOfBounds(
            index: toIndex,
            max: Int.max,
            message: "The toIndex is out of bounds",
            reject: reject)
        ) { return }
        try? player.moveItem(fromIndex: fromIndex, toIndex: toIndex)
        resolve(NSNull())
    }


    @objc
    public func removeUpcomingTracks(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.removeUpcomingItems()
        resolve(NSNull())
    }

    @objc
    public func skip(
        to trackIndex: Int,
        initialTime: Double,
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        if (rejectWhenTrackIndexOutOfBounds(index: trackIndex, reject: reject)) { return }

        if (rejectWhenNotInitialized(reject: reject)) { return }

        // Carry the caller's *intent* across the jump, not the momentary
        // transport state. `playerState` is an AVPlayerWrapperState, so
        // `.loading` / `.buffering` / `.ready` all compare false against
        // `.playing` — using it here silently force-paused any skip that
        // landed while the player was still spinning up (skipping right
        // after `play()`, or skipping onto a track that hadn't loaded).
        // `playWhenReady` is the intent flag and stays true across those
        // transitions, so a skip while playing keeps playing and a skip
        // while paused stays paused.
        try? player.jumpToItem(atIndex: trackIndex, playWhenReady: player.playWhenReady)

        // if an initialTime is passed the seek to it
        if (initialTime >= 0) {
            self.seekTo(time: initialTime, resolve: resolve, reject: reject)
        } else {
            resolve(NSNull())
        }
    }

    @objc
    public func skipToNext(
        initialTime: Double,
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.next()

        // if an initialTime is passed the seek to it
        if (initialTime >= 0) {
            self.seekTo(time: initialTime, resolve: resolve, reject: reject)
        } else {
            resolve(NSNull())
        }
    }

    @objc
    public func skipToPrevious(
        initialTime: Double,
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.previous()

        // if an initialTime is passed the seek to it
        if (initialTime >= 0) {
            self.seekTo(time: initialTime, resolve: resolve, reject: reject)
        } else {
            resolve(NSNull())
        }
    }

    @objc
    public func reset(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        // Snapshot the outgoing item before clearing so the defensive
        // event below can report the correct `lastTrack` / `lastIndex`.
        let lastIndex = player.currentIndex
        let lastItem: Track? = (lastIndex >= 0 && lastIndex < player.items.count)
            ? player.items[lastIndex] as? Track
            : nil
        let lastPosition = player.currentTime

        player.stop()
        player.clear()

        // SwiftAudioEx's `clear()` does not reliably fire the
        // `currentItem` change event on a bulk clear (it fires on
        // skip / next transitions), so `useActiveMediaItem` could keep
        // showing the track that was just removed. Emit the nil-track
        // transition ourselves. Omitting the `track` key is exactly
        // what `handleAudioPlayerCurrentItemChange` does when there's
        // no current item, and the JS hook reads a missing `track` as
        // "cleared". Idempotent if `clear()` did fire the event.
        var body: [String: Any] = [
            "lastPosition": lastPosition,
            "reason": CurrentItemChangeReason.playlistChanged.rawValue,
        ]
        if lastIndex >= 0 {
            body["lastIndex"] = lastIndex
        }
        if let lastTrack = lastItem?.toObject() {
            body["lastTrack"] = lastTrack
        }
        emit(event: EventType.PlaybackActiveTrackChanged, body: body)

        resolve(NSNull())
    }

    /// Returns whether playback was requested, so the bridge shows CarPlay's
    /// Now Playing template only when there is an item to play.
    @objc
    public func play(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) -> Bool {
        if (rejectWhenNotInitialized(reject: reject)) { return false }
        let started = startPlayback()
        resolve(NSNull())
        return started
    }

    private func startPlayback() -> Bool {
        // An empty queue is a no-op. Setting `playWhenReady` here would
        // start the next `add()` without a `play()`.
        guard let track = player.currentItem as? Track else {
            return false
        }
        // Eagerly push the active item's metadata to MPNowPlayingInfoCenter
        // before kicking playback. `automaticallyUpdateNowPlayingInfo`
        // publishes via a delegate callback that fires asynchronously
        // after the AVPlayer reaches `.playing`, which can race against
        // iOS querying the info center as the lock screen first appears.
        // Pushing it synchronously here means the lock-screen controls
        // appear populated on the very first play instead of needing
        // a second tap.
        Metadata.update(for: player, with: track.toObject())
        // `liveResumeBehavior: 'live-edge'` — catch a live stream up to
        // what's on air before resuming, instead of replaying the audio
        // buffered while we were paused. A remote play command with a JS
        // listener only emits `RemotePlay`; the app's handler then calls
        // `play()` or `setPlayWhenReady(true)`, and both snap.
        if (resumeLiveAtEdge) {
            snapToLiveEdgeIfLive()
        }
        player.play()
        return true
    }

    @objc
    public func pause(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.pause()
        resolve(NSNull())
    }

    @objc
    public func setPlayWhenReady(playWhenReady: Bool, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        if (playWhenReady && resumeLiveAtEdge) {
            snapToLiveEdgeIfLive()
        }
        player.playWhenReady = playWhenReady
        resolve(NSNull())
    }

    /// Synchronous `getPlayWhenReady` (A.1.a). Returns the in-memory
    /// `player.playWhenReady` Swift property. Throws via `NSException`
    /// if the player has not been initialized; the .mm bridge rethrows
    /// it on the JS thread so the sync TurboModule call fails loud.
    @objc
    public func getPlayWhenReadySync() -> NSNumber {
        if (!hasInitialized) {
            NSException(
                name: NSExceptionName("PlayerNotInitialized"),
                reason: "The player is not initialized. Call setupPlayer first.",
                userInfo: nil
            ).raise()
        }
        return NSNumber(value: player.playWhenReady)
    }

    @objc
    public func stop(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.stop()
        resolve(NSNull())
    }

    @objc
    public func seekTo(time: Double, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.seek(to: time)
        resolve(NSNull())
    }

    @objc
    public func seekBy(offset: Double, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.seek(by: offset)
        resolve(NSNull())
    }

    @objc
    public func seekToLiveEdge(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        snapToLiveEdgeIfLive()
        resolve(NSNull())
    }

    /// True when the active queue item is marked as a live stream.
    private var activeTrackIsLive: Bool {
        let index = player.currentIndex
        guard index >= 0, index < player.items.count else { return false }
        return (player.items[index] as? Track)?.isLiveStream == true
    }

    /// Snap to the live edge, but only for live items. Safe to call
    /// unconditionally — a no-op for on-demand tracks, for an empty
    /// queue, and for streams with no seekable range.
    private func snapToLiveEdgeIfLive() {
        guard activeTrackIsLive else { return }
        LiveEdge.snap(player: player)
    }

    @objc
    public func retry(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        player.reload(startFromCurrentTime: true)
        resolve(NSNull())
    }

    // MARK: - Preloading API (B3)

    @objc
    public func preloadNext(count: NSNumber, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        let n = max(0, count.intValue)
        if n == 0 {
            resolve(NSNull())
            return
        }
        let currentIndex = player.currentIndex
        // currentIndex of -1 / nothing-active means start from 0.
        let startIndex = currentIndex < 0 ? 0 : currentIndex + 1
        let endIndex = min(player.items.count, startIndex + n)
        if startIndex >= endIndex {
            resolve(NSNull())
            return
        }
        var entries: [(index: Int, url: URL, track: Track)] = []
        for i in startIndex..<endIndex {
            guard let track = player.items[i] as? Track else { continue }
            // Live streams are endless — the preloader drives completion
            // off `loadedTimeRanges` reaching a finite duration, which
            // never happens for Icecast/Shoutcast radio. Preloading one
            // would hold an open connection and an observation forever
            // without ever emitting `preload-completed`. Skip them.
            if track.isLiveStream == true {
                preloader.reportNotPreloaded(trackIndex: i, error: "Live streams are not preloaded")
                continue
            }
            let urlString = track.getSourceUrl()
            // Local files come back as paths; remote URLs as absoluteString.
            let url: URL
            if track.url.isLocal {
                url = URL(fileURLWithPath: urlString)
            } else if let parsed = URL(string: urlString) {
                url = parsed
            } else {
                preloader.reportNotPreloaded(trackIndex: i, error: "The track URL is not valid")
                continue
            }
            // Adaptive-streaming manifests (HLS / DASH / SmoothStreaming)
            // must not be preloaded. The preloader fronts the asset with
            // the byte-range cache, and a cache-fronted manifest fails
            // to load outright — the warm item is then swapped in over
            // the healthy cold one, so the track never plays
            // (`source / resource unavailable`). AVFoundation does its
            // own segment buffering for these anyway.
            if AudioCache.isStreamingManifest(url: url, trackType: track.type) {
                preloader.reportNotPreloaded(trackIndex: i, error: "HLS and DASH streams are not preloaded")
                continue
            }
            entries.append((index: i, url: url, track: track))
        }
        preloader.preload(tracks: entries)
        resolve(NSNull())
    }

    @objc
    public func cancelPreload(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        preloader.cancelAll()
        resolve(NSNull())
    }

    @objc
    public func setRepeatMode(repeatMode: NSNumber, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        // Unqualified: `RepeatMode` used to exist both in this module (a
        // shadow copy under ios/Vendor/SwiftAudio) and in the SwiftAudioEx
        // module, so this needed the module prefix to disambiguate. With
        // SwiftAudioEx vendored there is exactly one, and the prefix no
        // longer names a module.
        player.repeatMode = RepeatMode(rawValue: repeatMode.intValue) ?? .off
        resolve(NSNull())
    }

    @objc
    public func getRepeatMode(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        resolve(player.repeatMode.rawValue)
    }

    @objc
    public func setVolume(level: Float, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.volume = level
        resolve(NSNull())
    }

    @objc
    public func getVolume(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        resolve(player.volume)
    }

    @objc
    public func setRate(rate: Float, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        player.rate = rate
        resolve(NSNull())
    }

    @objc
    public func getRate(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        resolve(player.rate)
    }

    @objc
    public func getTrack(index: Double, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        let indexInt = Int(index)
        if (indexInt >= 0 && indexInt < player.items.count) {
            let track = player.items[indexInt]
            resolve((track as? Track)?.toObject())
        } else {
            resolve(NSNull())
        }
    }

    @objc
    public func setQueue(
        trackDicts: [[String: Any]],
        resolve: RCTPromiseResolveBlock,
        reject: RCTPromiseRejectBlock
    ) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        var tracks = [Track]()
        for trackDict in trackDicts {
            guard let track = Track(dictionary: trackDict) else {
                reject("invalid_track_object", "Track is missing a required key", nil)
                return
            }

            tracks.append(track)
        }
        player.clear()
        player.add(items: tracks)
        resolve(NSNull())
    }

    @objc
    public func getActiveTrack(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        let index = player.currentIndex
        if (index >= 0 && index < player.items.count) {
            let track = player.items[index]
            resolve((track as? Track)?.toObject())
        } else {
            resolve(NSNull())
        }
    }

    /// Synchronous `getActiveTrackIndex` (A.1.a). Returns the in-memory
    /// `player.currentIndex` (a Swift property on `QueuedAudioPlayer`)
    /// wrapped in `NSNumber`, or `NSNull` when no track is active.
    @objc
    public func getActiveTrackIndexSync() -> NSObject {
        if (!hasInitialized) {
            NSException(
                name: NSExceptionName("PlayerNotInitialized"),
                reason: "The player is not initialized. Call setupPlayer first.",
                userInfo: nil
            ).raise()
        }
        let index = player.currentIndex
        if index < 0 || index >= player.items.count {
            return NSNull()
        }
        return NSNumber(value: index)
    }

    /// Synchronous `getProgress`. Reads `player.currentTime`,
    /// `player.duration`, and `player.bufferedPosition` off the Swift
    /// properties on `QueuedAudioPlayer`. Throws via `NSException` when
    /// the player has not been initialised; the .mm bridge rethrows it
    /// on the JS thread.
    @objc
    public func getProgressSync() -> NSDictionary {
        if (!hasInitialized) {
            NSException(
                name: NSExceptionName("PlayerNotInitialized"),
                reason: "The player is not initialized. Call setupPlayer first.",
                userInfo: nil
            ).raise()
        }
        return [
            "position": player.currentTime,
            "duration": player.duration,
            "buffered": player.bufferedPosition
        ]
    }

    /// Synchronous queue snapshot. Iterates `player.items` and calls
    /// `Track.toObject()` on each.
    @objc
    public func getQueueSync() -> NSArray {
        if (!hasInitialized) {
            NSException(
                name: NSExceptionName("PlayerNotInitialized"),
                reason: "The player is not initialized. Call setupPlayer first.",
                userInfo: nil
            ).raise()
        }
        return player.items.map { ($0 as! Track).toObject() } as NSArray
    }

    /// Synchronous `isPlaying`. Returns `true` iff the player state is
    /// `.playing`. Wrapping in `NSNumber` so the .mm bridge can return
    /// it as a TurboModule sync `boolean`.
    @objc
    public func isPlayingSync() -> NSNumber {
        if (!hasInitialized) {
            NSException(
                name: NSExceptionName("PlayerNotInitialized"),
                reason: "The player is not initialized. Call setupPlayer first.",
                userInfo: nil
            ).raise()
        }
        return NSNumber(value: player.playerState == .playing)
    }

    @objc
    public func getPlaybackState(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        resolve(getPlaybackStateBodyKeyValues(state: player.playerState))
    }

    @objc
    public func updateMetadata(for trackIndex: Int, metadata: [String: Any], resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        if (rejectWhenTrackIndexOutOfBounds(index: trackIndex, reject: reject)) { return }

        let track : Track = player.items[trackIndex] as! Track;
        track.updateMetadata(dictionary: metadata)

        if (player.currentIndex == trackIndex) {
            Metadata.update(for: player, with: metadata)
        }

        resolve(NSNull())
    }

    @objc
    public func updateNowPlayingMetadata(metadata: [String: Any], resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        Metadata.update(for: player, with: metadata)
        resolve(NSNull())
    }

    private func getPlaybackStateErrorKeyValues() -> Dictionary<String, Any> {
        switch player.playbackError {
            case .failedToLoadKeyValue: return [
                "message": "Failed to load resource",
                "code": "ios_failed_to_load_resource"
            ]
            case .invalidSourceUrl: return [
                "message": "The source url was invalid",
                "code": "ios_invalid_source_url"
            ]
            case .notConnectedToInternet: return [
                "message": "A network resource was requested, but an internet connection has not been established and can’t be established automatically.",
                "code": "ios_not_connected_to_internet"
            ]
            case .playbackFailed: return [
                "message": "Playback of the track failed",
                "code": "ios_playback_failed"
            ]
            case .itemWasUnplayable: return [
                "message": "The track could not be played",
                "code": "ios_track_unplayable"
            ]
            default: return [
                "message": "A playback error occurred",
                "code": "ios_playback_error"
            ]
        }
    }

    private func getPlaybackStateBodyKeyValues(state: AudioPlayerState) -> Dictionary<String, Any> {
        var body: Dictionary<String, Any> = ["state": State.fromPlayerState(state: state).rawValue]
        if (state == AudioPlayerState.failed) {
            body["error"] = getPlaybackStateErrorKeyValues()
        }
        return body
    }

    // MARK: - QueuedAudioPlayer Event Handlers

    func handleAudioPlayerStateChange(state: AVPlayerWrapperState) {
        reportFinalProgress(before: state)
        emit(event: EventType.PlaybackState, body: getPlaybackStateBodyKeyValues(state: state))
        if (state == .ended) {
            emit(event: EventType.PlaybackQueueEnded, body: [
                "track": player.currentIndex,
                "position": player.currentTime,
            ] as [String : Any])
        }
    }

    func handleAudioPlayerCommonMetadataReceived(metadata: [AVMetadataItem]) {
        let commonMetadata = MetadataAdapter.convertToCommonMetadata(metadata: metadata, skipRaw: true)
        emit(event: EventType.MetadataCommonReceived, body: ["metadata": commonMetadata])
        // Stream-driven metadata merger (default on; opt out via
        // `mergeStreamMetadata: false`). Applies non-empty fields from
        // the AVPlayer common-metadata payload over the active Track,
        // pushes the merged view to MPNowPlayingInfoCenter / Control
        // Center / CarPlay through the same `Metadata.update` path that
        // the public `updateMetadataForTrack` JS API uses, and emits
        // `MediaMetadataChanged` with the merged track snapshot.
        mergeStreamMetadataIfEnabled(commonMetadata: commonMetadata)
    }

    /// Maps the iOS common-metadata payload onto a Track-compatible
    /// dictionary (only non-empty fields), then routes it through the
    /// same path `updateMetadataForTrack` uses. Safe to call on every
    /// common-metadata callback — early-returns when the flag is off,
    /// no active item is loaded, or the payload contains nothing
    /// worth merging.
    private func mergeStreamMetadataIfEnabled(commonMetadata: [String: Any]) {
        if (!mergeStreamMetadata) { return }
        if (!hasInitialized) { return }
        let index = player.currentIndex
        if (index < 0 || index >= player.items.count) { return }
        guard let track = player.items[index] as? Track else { return }

        // Map iOS common-metadata keys -> Track.updateMetadata keys.
        // Only carry over fields the stream actually provided (non-nil,
        // non-empty string). Order is the existing source-of-truth
        // preference: title/artist/album come straight from the common
        // identifiers; date falls back to year when the stream only
        // ships a year tag (typical for ID3v1 / ICY).
        var merged: [String: Any] = [:]
        if let title = commonMetadata["title"] as? String, !title.isEmpty {
            merged["title"] = title
        }
        if let artist = commonMetadata["artist"] as? String, !artist.isEmpty {
            merged["artist"] = artist
        }
        if let album = commonMetadata["albumName"] as? String, !album.isEmpty {
            merged["album"] = album
        }
        if let genre = commonMetadata["genre"] as? String, !genre.isEmpty {
            merged["genre"] = genre
        }
        if let desc = commonMetadata["description"] as? String, !desc.isEmpty {
            merged["description"] = desc
        }
        if let date = (commonMetadata["creationDate"] as? String) ??
                      (commonMetadata["creationYear"] as? String),
           !date.isEmpty {
            merged["date"] = date
        }
        if let artwork = commonMetadata["artworkUri"] as? String, !artwork.isEmpty {
            merged["artwork"] = artwork
        }

        if (merged.isEmpty) { return }

        track.updateMetadata(dictionary: merged)
        Metadata.update(for: player, with: merged)
        emit(event: EventType.MediaMetadataChanged, body: [
            "index": index,
            "track": track.toObject(),
        ])
    }

    func handleAudioPlayerChapterMetadataReceived(metadata: [AVTimedMetadataGroup]) {
        let metadataItems = MetadataAdapter.convertToGroupedMetadata(metadataGroups: metadata);
        emit(event: EventType.MetadataChapterReceived, body:  ["metadata": metadataItems])
    }

    func handleAudioPlayerTimedMetadataReceived(metadata: [AVTimedMetadataGroup]) {
        let metadataItems = MetadataAdapter.convertToGroupedMetadata(metadataGroups: metadata);
        emit(event: EventType.MetadataTimedReceived, body: ["metadata": metadataItems])

        // ICY `StreamTitle` rotations on a live stream arrive as *timed*
        // metadata — AVPlayer delivers an item's common metadata only
        // once at load, so the common-metadata handler fires just once
        // and the now-playing title would otherwise freeze on the first
        // track. Route timed updates through the same stream-merge path
        // so the lock screen / CarPlay title and the `MediaMetadataChanged`
        // event keep updating as the station's current track changes,
        // matching Android. Honours the same `mergeStreamMetadata` flag.
        let flattenedItems = metadata.flatMap { $0.items }
        if !flattenedItems.isEmpty {
            let commonMetadata = MetadataAdapter.convertToCommonMetadata(
                metadata: flattenedItems,
                skipRaw: true
            )
            mergeStreamMetadataIfEnabled(commonMetadata: commonMetadata)
        }
    }

    func handleAudioPlayerFailed(error: Error?) {
        emit(event: EventType.PlaybackError, body: ["error": error?.localizedDescription])
    }

    func handleAudioPlayerCurrentItemChange(
        item: AudioItem?,
        index: Int?,
        lastItem: AudioItem?,
        lastIndex: Int?,
        lastPosition: Double?,
        reason: CurrentItemChangeReason
    ) {

        // Sleep timer endOfTrack countdown.
        if case .endOfTrack(let tracksRemaining, let fadeMs) = sleepTimerKind {
            // A new currentItem means the previous track ended/transitioned.
            // We only count transitions where we had a previous item. A
            // repeat-one loop (`reason == .repeatTrack`) arrives here too,
            // with the same item before and after, so "stop at the end of
            // this track" also stops a track that is set to repeat. The
            // event is emitted just after the loop restarted playback, so
            // the pause in `expireSleepTimer` wins over the replay.
            if lastItem != nil {
                sleepTimerTracksElapsed += 1
                if sleepTimerTracksElapsed >= tracksRemaining {
                    expireSleepTimer()
                } else if fadeMs > 0 {
                    // Optional: schedule fade for the final track once we
                    // know we're on the last track-before-expiry. We
                    // schedule when entering the final track.
                    let remaining = tracksRemaining - sleepTimerTracksElapsed
                    if remaining == 1 {
                        scheduleEndOfTrackFadeIfNeeded(fadeMs: fadeMs)
                    }
                }
            }
        }

        if let item = item {
            DispatchQueue.main.async {
                UIApplication.shared.beginReceivingRemoteControlEvents();
            }
            // Update now playing controller with isLiveStream option from track
            if self.player.automaticallyUpdateNowPlayingInfo {
                let isTrackLiveStream = (item as? Track)?.isLiveStream ?? false
                self.player.nowPlayingInfoController.set(keyValue: NowPlayingInfoProperty.isLiveStream(isTrackLiveStream))
            }
        } else {
            DispatchQueue.main.async {
                UIApplication.shared.endReceivingRemoteControlEvents();
            }
        }

        if ((item != nil && lastItem == nil) || item == nil) {
            configureAudioSession();
        }

        var a: Dictionary<String, Any> = ["lastPosition": lastPosition ?? 0]
        if let lastIndex = lastIndex {
            a["lastIndex"] = lastIndex
        }

        if let lastTrack = (lastItem as? Track)?.toObject() {
            a["lastTrack"] = lastTrack
        }

        if let index = index {
            a["index"] = index
        }

        if let track = (item as? Track)?.toObject() {
            a["track"] = track
        }
        a["reason"] = reason.rawValue
        emit(event: EventType.PlaybackActiveTrackChanged, body: a)
    }

    func handleAudioPlayerSecondElapse(seconds: Double) {
        // because you cannot prevent the `event.secondElapse` from firing
        // do not emit an event if `progressUpdateEventInterval` is nil
        // additionally, there are certain instances in which this event is emitted
        // _after_ a manipulation to the queu causing no currentItem to exist (see reset)
        // in which case we shouldn't emit anything or we'll get an exception.
        if !shouldEmitProgressEvent || player.currentItem == nil { return }
        progressLock.lock()
        defer { progressLock.unlock() }
        let position = player.currentTime
        if reportedFinalProgress && position == lastProgressPosition { return }
        emitProgress(position: position)
    }

    /// AVPlayer reports the time once more when it pauses or ends, in no
    /// fixed order with the state. Report it first, so an app that saves the
    /// position on `paused` or `ended` has the final one.
    private func reportFinalProgress(before state: AVPlayerWrapperState) {
        progressLock.lock()
        defer { progressLock.unlock() }
        // The queue may have moved on to another track since the state changed.
        let isFinal = (state == .paused || state == .ended) && player.playerState == state
        reportedFinalProgress = isFinal
        if !isFinal || !shouldEmitProgressEvent || player.currentItem == nil { return }
        let position = player.currentTime
        if position != lastProgressPosition {
            emitProgress(position: position)
        }
    }

    /// Call with `progressLock` held.
    private func emitProgress(position: Double) {
        lastProgressPosition = position
        emit(
            event: EventType.PlaybackProgressUpdated,
            body: [
                "position": position,
                "duration": player.duration,
                "buffered": player.bufferedPosition,
                "track": player.currentIndex,
            ]
        )
    }

    func handlePlayWhenReadyChange(playWhenReady: Bool) {
        configureAudioSession();
        emit(
            event: EventType.PlaybackPlayWhenReadyChanged,
            body: [
                "playWhenReady": playWhenReady
            ]
        )
    }

    // MARK: - AirPlay (B2)

    /// Imperatively presents the system AirPlay route picker.
    ///
    /// The native trigger lives in `AirPlayRoutePickerPresenter`. The picker
    /// must be presented on the main thread because it manipulates UIKit
    /// view hierarchy.
    @objc
    public func presentAirPlayPicker(resolve: @escaping RCTPromiseResolveBlock, reject: @escaping RCTPromiseRejectBlock) {
        DispatchQueue.main.async {
            let success = AirPlayRoutePickerPresenter.shared.present()
            if success {
                resolve(NSNull())
            } else {
                reject(
                    "airplay_picker_unavailable",
                    "Could not present the AirPlay picker. The host app may have no key window or the underlying AVRoutePickerView workaround failed.",
                    nil
                )
            }
        }
    }

    // MARK: - Audio Route

    /// Synchronous TurboModule getter — returns the current outputs
    /// from the AudioRouteMonitor mirror.
    @objc
    public func getAudioRouteSync() -> NSArray {
        return AudioRouteMonitor.shared.snapshotOutputs() as NSArray
    }

    /// Async variant — re-queries AVAudioSession and returns both inputs
    /// and outputs.
    @objc
    public func getAudioRouteAsync(
        resolve: @escaping RCTPromiseResolveBlock,
        reject _: @escaping RCTPromiseRejectBlock
    ) {
        resolve(AudioRouteMonitor.shared.snapshotFull())
    }

    // MARK: - Sleep Timer

    @objc
    public func setSleepTimer(mode: NSDictionary?, resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }

        // Always cancel any existing timer first (also restores volume).
        cancelSleepTimerInternal(restoreVolume: true)

        if mode == nil {
            resolve(NSNull())
            return
        }

        guard let dict = mode as? [String: Any], let typeStr = dict["type"] as? String else {
            reject("invalid_sleep_timer_mode", "Sleep timer mode is missing or malformed", nil)
            return
        }

        switch typeStr {
        case "duration":
            guard let ms = (dict["ms"] as? NSNumber)?.intValue, ms > 0 else {
                reject("invalid_sleep_timer_mode", "Sleep timer duration: `ms` must be a positive number", nil)
                return
            }
            let fadeMs = max(0, (dict["fadeMs"] as? NSNumber)?.intValue ?? 0)
            armDurationTimer(ms: ms, fadeMs: min(fadeMs, ms))
        case "endOfTrack":
            let tracksRemaining = max(1, (dict["tracksRemaining"] as? NSNumber)?.intValue ?? 1)
            let fadeMs = max(0, (dict["fadeMs"] as? NSNumber)?.intValue ?? 0)
            armEndOfTrackTimer(tracksRemaining: tracksRemaining, fadeMs: fadeMs)
        default:
            reject("invalid_sleep_timer_mode", "Unknown sleep timer mode type: \(typeStr)", nil)
            return
        }

        resolve(NSNull())
    }

    @objc
    public func getSleepTimer(resolve: RCTPromiseResolveBlock, reject: RCTPromiseRejectBlock) {
        if (rejectWhenNotInitialized(reject: reject)) { return }
        guard let kind = sleepTimerKind else {
            resolve(["active": false])
            return
        }
        var modeDict: [String: Any] = [:]
        var remainingMs: Int? = nil
        switch kind {
        case .duration(let ms, let fadeMs):
            modeDict["type"] = "duration"
            modeDict["ms"] = ms
            if fadeMs > 0 { modeDict["fadeMs"] = fadeMs }
            if let armedAt = sleepTimerArmedAt {
                let elapsed = Int(Date().timeIntervalSince(armedAt) * 1000)
                remainingMs = max(0, sleepTimerDurationMs - elapsed)
            }
        case .endOfTrack(let tracksRemaining, let fadeMs):
            modeDict["type"] = "endOfTrack"
            modeDict["tracksRemaining"] = tracksRemaining - sleepTimerTracksElapsed
            if fadeMs > 0 { modeDict["fadeMs"] = fadeMs }
        }
        var body: [String: Any] = ["active": true, "mode": modeDict]
        if let rms = remainingMs { body["remainingMs"] = rms }
        resolve(body)
    }

    private func armDurationTimer(ms: Int, fadeMs: Int) {
        sleepTimerKind = .duration(ms: ms, fadeMs: fadeMs)
        sleepTimerArmedAt = Date()
        sleepTimerDurationMs = ms
        sleepTimerOriginalVolume = player.volume
        sleepTimerIsFading = false

        // Countdown: fires once when the duration elapses.
        let countdown = DispatchSource.makeTimerSource(queue: sleepTimerQueue)
        countdown.schedule(deadline: .now() + .milliseconds(ms))
        countdown.setEventHandler { [weak self] in
            guard let self = self else { return }
            DispatchQueue.main.async { self.expireSleepTimer() }
        }
        countdown.resume()
        sleepTimerCountdown = countdown

        // Schedule fade if requested. Fade begins (ms - fadeMs) from now.
        if fadeMs > 0 {
            let fadeDelayMs = max(0, ms - fadeMs)
            sleepTimerQueue.asyncAfter(deadline: .now() + .milliseconds(fadeDelayMs)) { [weak self] in
                guard let self = self else { return }
                guard self.sleepTimerKind != nil else { return }
                DispatchQueue.main.async { self.startFade(fadeMs: fadeMs) }
            }
        }

        startSleepTimerTick()
    }

    private func armEndOfTrackTimer(tracksRemaining: Int, fadeMs: Int) {
        sleepTimerKind = .endOfTrack(tracksRemaining: tracksRemaining, fadeMs: fadeMs)
        sleepTimerArmedAt = Date()
        sleepTimerOriginalVolume = player.volume
        sleepTimerTracksElapsed = 0
        sleepTimerIsFading = false

        // For endOfTrack, no countdown timer — we react to track
        // transitions in handleAudioPlayerCurrentItemChange. We still
        // emit ticks at 1Hz so consumers can show "ends after this
        // track" UI.
        startSleepTimerTick()

        // If only 1 track remaining and we have a fade, we may already
        // be on the final track — schedule the fade based on the
        // current track's remaining duration.
        if tracksRemaining == 1 && fadeMs > 0 {
            scheduleEndOfTrackFadeIfNeeded(fadeMs: fadeMs)
        }
    }

    private func scheduleEndOfTrackFadeIfNeeded(fadeMs: Int) {
        // If duration is unknown (live stream), skip — fade will not
        // apply on the final track.
        let duration = player.duration
        let position = player.currentTime
        guard duration.isFinite, duration > 0 else { return }
        let remainingSec = max(0, duration - position)
        let remainingMs = Int(remainingSec * 1000)
        let fadeDelayMs = max(0, remainingMs - fadeMs)
        sleepTimerQueue.asyncAfter(deadline: .now() + .milliseconds(fadeDelayMs)) { [weak self] in
            guard let self = self else { return }
            guard self.sleepTimerKind != nil else { return }
            DispatchQueue.main.async { self.startFade(fadeMs: fadeMs) }
        }
    }

    private func startSleepTimerTick() {
        sleepTimerTick?.cancel()
        let tick = DispatchSource.makeTimerSource(queue: sleepTimerQueue)
        tick.schedule(deadline: .now() + .seconds(1), repeating: .seconds(1))
        tick.setEventHandler { [weak self] in
            guard let self = self else { return }
            DispatchQueue.main.async { self.emitSleepTimerTick() }
        }
        tick.resume()
        sleepTimerTick = tick
    }

    private func emitSleepTimerTick() {
        guard let kind = sleepTimerKind else { return }
        var modeDict: [String: Any] = [:]
        var body: [String: Any] = [:]
        switch kind {
        case .duration(let ms, let fadeMs):
            modeDict["type"] = "duration"
            modeDict["ms"] = ms
            if fadeMs > 0 { modeDict["fadeMs"] = fadeMs }
            if let armedAt = sleepTimerArmedAt {
                let elapsed = Int(Date().timeIntervalSince(armedAt) * 1000)
                body["remainingMs"] = max(0, ms - elapsed)
            }
        case .endOfTrack(let tracksRemaining, let fadeMs):
            modeDict["type"] = "endOfTrack"
            modeDict["tracksRemaining"] = tracksRemaining - sleepTimerTracksElapsed
            if fadeMs > 0 { modeDict["fadeMs"] = fadeMs }
        }
        body["mode"] = modeDict
        emit(event: EventType.SleepTimerTick, body: body)
    }

    private func startFade(fadeMs: Int) {
        guard sleepTimerKind != nil, !sleepTimerIsFading else { return }
        sleepTimerIsFading = true
        sleepTimerFadeStartedAt = Date()
        let stepIntervalMs = 33 // ~30Hz
        let fader = DispatchSource.makeTimerSource(queue: sleepTimerQueue)
        fader.schedule(deadline: .now(), repeating: .milliseconds(stepIntervalMs))
        let originalVolume = sleepTimerOriginalVolume
        fader.setEventHandler { [weak self] in
            guard let self = self else { return }
            guard let started = self.sleepTimerFadeStartedAt else { return }
            let elapsed = Date().timeIntervalSince(started) * 1000
            let progress = min(1.0, max(0.0, elapsed / Double(fadeMs)))
            // x² (quadratic) curve: (1 - p)^2
            let mult = (1.0 - progress) * (1.0 - progress)
            let newVolume = originalVolume * Float(mult)
            DispatchQueue.main.async {
                self.player.volume = newVolume
            }
            if progress >= 1.0 {
                self.sleepTimerFader?.cancel()
                self.sleepTimerFader = nil
            }
        }
        fader.resume()
        sleepTimerFader = fader
    }

    private func expireSleepTimer() {
        guard let kind = sleepTimerKind else { return }
        var modeDict: [String: Any] = [:]
        switch kind {
        case .duration(let ms, let fadeMs):
            modeDict["type"] = "duration"
            modeDict["ms"] = ms
            if fadeMs > 0 { modeDict["fadeMs"] = fadeMs }
        case .endOfTrack(let tracksRemaining, let fadeMs):
            modeDict["type"] = "endOfTrack"
            modeDict["tracksRemaining"] = tracksRemaining
            if fadeMs > 0 { modeDict["fadeMs"] = fadeMs }
        }
        emit(event: EventType.SleepTimerExpired, body: ["mode": modeDict])
        // Pause via the existing pause path.
        player.pause()
        // Restore volume to pre-fade level so the next play() isn't silent.
        let original = sleepTimerOriginalVolume
        cancelSleepTimerInternal(restoreVolume: false)
        player.volume = original
    }

    private func cancelSleepTimerInternal(restoreVolume: Bool) {
        sleepTimerCountdown?.cancel(); sleepTimerCountdown = nil
        sleepTimerTick?.cancel(); sleepTimerTick = nil
        sleepTimerFader?.cancel(); sleepTimerFader = nil
        if restoreVolume && sleepTimerKind != nil {
            player.volume = sleepTimerOriginalVolume
        }
        sleepTimerKind = nil
        sleepTimerArmedAt = nil
        sleepTimerDurationMs = 0
        sleepTimerTracksElapsed = 0
        sleepTimerIsFading = false
        sleepTimerFadeStartedAt = nil
    }
}


@objc public protocol NativeTrackPlayerImplDelegate {
    func sendEvent(name: String, body: Any)
}

extension NativeTrackPlayerImpl {
    @objc(constantsToExport)
    public static var constantsToExport: [AnyHashable: Any] {
        return [
            "STATE_NONE": State.none.rawValue,
            "STATE_READY": State.ready.rawValue,
            "STATE_PLAYING": State.playing.rawValue,
            "STATE_PAUSED": State.paused.rawValue,
            "STATE_STOPPED": State.stopped.rawValue,
            "STATE_BUFFERING": State.buffering.rawValue,
            "STATE_LOADING": State.loading.rawValue,
            "STATE_ERROR": State.error.rawValue,

            "TRACK_PLAYBACK_ENDED_REASON_END": PlaybackEndedReason.playedUntilEnd.rawValue,
            "TRACK_PLAYBACK_ENDED_REASON_JUMPED": PlaybackEndedReason.jumpedToIndex.rawValue,
            "TRACK_PLAYBACK_ENDED_REASON_NEXT": PlaybackEndedReason.skippedToNext.rawValue,
            "TRACK_PLAYBACK_ENDED_REASON_PREVIOUS": PlaybackEndedReason.skippedToPrevious.rawValue,
            "TRACK_PLAYBACK_ENDED_REASON_STOPPED": PlaybackEndedReason.playerStopped.rawValue,

            "PITCH_ALGORITHM_LINEAR": PitchAlgorithm.linear.rawValue,
            "PITCH_ALGORITHM_MUSIC": PitchAlgorithm.music.rawValue,
            "PITCH_ALGORITHM_VOICE": PitchAlgorithm.voice.rawValue,

            "CAPABILITY_PLAY": Capability.play.rawValue,
            "CAPABILITY_PLAY_FROM_ID": "NOOP",
            "CAPABILITY_PLAY_FROM_SEARCH": "NOOP",
            "CAPABILITY_PAUSE": Capability.pause.rawValue,
            "CAPABILITY_STOP": Capability.stop.rawValue,
            "CAPABILITY_SEEK_TO": Capability.seek.rawValue,
            "CAPABILITY_SKIP": "NOOP",
            "CAPABILITY_SKIP_TO_NEXT": Capability.next.rawValue,
            "CAPABILITY_SKIP_TO_PREVIOUS": Capability.previous.rawValue,
            "CAPABILITY_SET_RATING": "NOOP",
            "CAPABILITY_JUMP_FORWARD": Capability.jumpForward.rawValue,
            "CAPABILITY_JUMP_BACKWARD": Capability.jumpBackward.rawValue,
            "CAPABILITY_LIKE": Capability.like.rawValue,
            "CAPABILITY_DISLIKE": Capability.dislike.rawValue,
            "CAPABILITY_BOOKMARK": Capability.bookmark.rawValue,

            "REPEAT_OFF": RepeatMode.off.rawValue,
            "REPEAT_TRACK": RepeatMode.track.rawValue,
            "REPEAT_QUEUE": RepeatMode.queue.rawValue,
        ]
    }

    @objc(supportedEvents)
    public static var supportedEvents: [String] {
        var events = EventType.allRawValues()

        // Android only. iOS sends its toggle command as `remote-play` or
        // `remote-pause`; listing this lets a shared listener register.
        events.append("remote-play-pause")

        // Cast (C3) events emitted from the Obj-C bridge.
        events.append("cast-state-changed")
        events.append("cast-device-connected")
        events.append("cast-device-disconnected")

        // Browse / CarPlay (D2a) events emitted from the Obj-C bridge.
        // `remote-play-id` is the CarPlay tap-on-playable hand-off; we
        // re-use the existing Android-side event name so consumer apps
        // can use one listener for both surfaces.
        events.append("browse-children-requested")
        events.append("browse-refresh-requested")
        events.append("remote-play-id")

        return events
    }
}
