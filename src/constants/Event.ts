// Modified 2026-05-08 for react-native-audio-player: add Cast events (C2) and
// BrowseChildrenRequested event for the Android Auto / CarPlay browse-tree IPC pattern (D1a).
export enum Event {
  PlayerError = 'player-error',

  /** Fired when the state of the player changes. */
  PlaybackState = 'playback-state',
  /** Fired when a playback error occurs. */
  PlaybackError = 'playback-error',
  /** Fired after playback has paused due to the queue having reached the end. */
  PlaybackQueueEnded = 'playback-queue-ended',
  /**
   * Fired when another track has become active or when there no longer is an
   * active track.
   **/
  PlaybackActiveTrackChanged = 'playback-active-track-changed',
  /**
   * Fired when playback play when ready has changed.
   **/
  PlaybackPlayWhenReadyChanged = 'playback-play-when-ready-changed',
  /**
   * Fired when playback progress has been updated.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#playbackprogressupdated
   **/
  PlaybackProgressUpdated = 'playback-progress-updated',
  /**
   * Android media3 playback resumption. most likely require a
   * headless setup.
   */
  PlaybackResume = 'android-playback-resume',
  /**
   * Fired when the user presses the play button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteplay
   **/
  RemotePlay = 'remote-play',
  /**
   * Fired when the user presses the play/pause button.
   **/
  RemotePlayPause = 'remote-play-pause',
  /**
   * Fired when the user presses the pause button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotepause
   **/
  RemotePause = 'remote-pause',
  /**
   * Fired when the user presses the stop button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotestop
   **/
  RemoteStop = 'remote-stop',
  /**
   * Fired when the user presses the next track button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotenext
   **/
  RemoteNext = 'remote-next',
  /**
   * Fired when the user presses the previous track button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteprevious
   **/
  RemotePrevious = 'remote-previous',
  /**
   * Fired when the user presses the jump forward button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotejumpforward
   **/
  RemoteJumpForward = 'remote-jump-forward',
  /**
   * Fired when the user presses the jump backward button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotejumpbackward
   **/
  RemoteJumpBackward = 'remote-jump-backward',
  /**
   * Fired when the user changes the position of the timeline.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteseek
   **/
  RemoteSeek = 'remote-seek',
  /**
   * Fired when the user changes the rating for the track remotely.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotesetrating
   **/
  RemoteSetRating = 'remote-set-rating',
  /**
   * Fired when the app needs to handle an audio interruption.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteduck
   **/
  RemoteDuck = 'remote-duck',
  /**
   * (iOS only) Fired when the user presses the like button in the now playing
   * center.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotelike-ios-only
   **/
  RemoteLike = 'remote-like',
  /**
   * (iOS only) Fired when the user presses the dislike button in the now playing
   * center.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotedislike-ios-only
   **/
  RemoteDislike = 'remote-dislike',
  /** (iOS only) Fired when the user presses the bookmark button in the now
   * playing center.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remotebookmark-ios-only
   **/
  RemoteBookmark = 'remote-bookmark',
  /**
   * (Android only) Fired when the user selects a track from an external device.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteplayid
   **/
  RemotePlayId = 'remote-play-id',
  /**
   * (Android only) Fired when the user searches for a track (usually voice search).
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteplaysearch
   **/
  RemotePlaySearch = 'remote-play-search',
  /**
   * (Android only) Fired when the user presses the skip button.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#remoteskip
   **/
  RemoteSkip = 'remote-skip',
  /** (iOS only) Fired when chapter metadata is received.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#chaptermetadatareceived
   **/
  MetadataChapterReceived = 'metadata-chapter-received',
  /**
   * Fired when metadata is received at a specific time in the audio.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#timedmetadatareceived
   **/
  MetadataTimedReceived = 'metadata-timed-received',
  /**
   * Fired when common (static) metadata is received.
   * See https://doublesymmetry.github.io/react-native-track-player/docs/api/events#commonmetadatareceived
   **/
  MetadataCommonReceived = 'metadata-common-received',
  /**
   * Fired when the effective metadata view of the active track
   * changes — either because incoming stream metadata (ICY / ID3 /
   * common metadata) merged into the active item in place, or
   * because the host app called `updateMetadataForTrack(currentIndex, …)`.
   *
   * Distinct from {@link MetadataCommonReceived} (raw, unmerged stream
   * truth) and {@link PlaybackActiveTrackChanged} (fires only on
   * item-level transitions). Use this when you need the *merged* view
   * — e.g. driving a now-playing UI from the same source of truth the
   * lock-screen / CarPlay templates see — and use `MetadataCommonReceived`
   * when you need raw stream-truth (e.g. scrobbling).
   *
   * Gated by the player-options flag `mergeStreamMetadata` (default
   * `true`). When set to `false`, the merge step and this event are
   * skipped; `MetadataCommonReceived` still fires.
   **/
  MediaMetadataChanged = 'media-metadata-changed',
  /**
   * Fired periodically while a preload requested via `preloadNext()` is in
   * progress. Payload: `{ trackIndex, bytesLoaded, bytesTotal? }`.
   * Debounced at the native layer to roughly 10Hz per track.
   **/
  PreloadProgress = 'preload-progress',
  /**
   * Fired when an individual track requested via `preloadNext()` has finished
   * preloading. Payload: `{ trackIndex }`.
   **/
  PreloadCompleted = 'preload-completed',
  /**
   * Fired when an individual track requested via `preloadNext()` failed or
   * was skipped. Payload: `{ trackIndex, reason, error? }`.
   **/
  PreloadFailed = 'preload-failed',
  /**
   * Fired when an android connector connects to MusicService.
   * typical controllers are media notification and Android Auto.
   **/
  AndroidConnectorConnected = 'android-controller-connected',
  /**
   * Fired when an android connector connects to MusicService.
   * typical controllers are media notification and Android Auto.
   **/
  AndroidConnectorDisconnected = 'android-controller-disconnected',
  /**
   * Fired when a sleep timer expires, immediately before playback is
   * paused by the timer.
   **/
  SleepTimerExpired = 'sleep-timer-expired',
  /**
   * Fired ~1Hz while a sleep timer is active. The payload contains the
   * approximate remaining milliseconds and the timer mode.
   **/
  SleepTimerTick = 'sleep-timer-tick',
  /**
   * Fired when the {@link CastState} of the Cast subsystem changes — for
   * example when a receiver becomes available, when a connection completes,
   * or when the user disconnects.
   *
   * Payload: {@link CastStateChangedEvent}
   */
  CastStateChanged = 'cast-state-changed',
  /**
   * Fired after a successful connection to a Cast receiver.
   *
   * Payload: {@link CastDeviceConnectedEvent}
   */
  CastDeviceConnected = 'cast-device-connected',
  /**
   * Fired after disconnecting from a Cast receiver (user-initiated or
   * network-loss).
   *
   * Payload: {@link CastDeviceDisconnectedEvent}
   */
  CastDeviceDisconnected = 'cast-device-disconnected',
  /**
   * Fired when a connected media browse client (e.g. Android Auto, or
   * CarPlay in a future release) requests the children of a browse-tree
   * node. Most apps consume this indirectly via `TrackPlayer.setBrowseTree`
   * which installs a resolver-wrapper listener; advanced apps can listen
   * directly and reply via the internal `provideBrowseChildren` IPC method.
   *
   * Payload: `{ parentId: string; requestId: number }`.
   **/
  BrowseChildrenRequested = 'browse-children-requested',
}
