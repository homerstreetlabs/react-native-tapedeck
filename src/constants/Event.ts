// Modified 2026-05-08 through 2026-05-22 for react-native-audio-player.
// Apache-2.0 §4(c) notice. Added: Cast events (CastStateChanged,
// CastDeviceConnected, CastDeviceDisconnected), BrowseChildrenRequested
// for Android Auto / CarPlay browse-tree IPC, SleepTimerExpired /
// SleepTimerTick, PreloadProgress / PreloadCompleted / PreloadFailed,
// AndroidConnectorConnected / AndroidConnectorDisconnected,
// MediaMetadataChanged (merged view of the active item driven by the
// stream-driven-metadata merger), and BrowseRefreshRequested.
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
   **/
  PlaybackProgressUpdated = 'playback-progress-updated',
  /**
   * Android media3 playback resumption. most likely require a
   * headless setup.
   */
  PlaybackResume = 'android-playback-resume',
  /**
   * Fired when the user presses the play button.
   **/
  RemotePlay = 'remote-play',
  /**
   * Fired on Android when the user presses a play/pause toggle, such as a
   * headset button. iOS sends the toggle as `RemotePlay` or `RemotePause`.
   **/
  RemotePlayPause = 'remote-play-pause',
  /**
   * Fired when the user presses the pause button.
   **/
  RemotePause = 'remote-pause',
  /**
   * Fired when the user presses the stop button.
   **/
  RemoteStop = 'remote-stop',
  /**
   * Fired when the user presses the next track button.
   **/
  RemoteNext = 'remote-next',
  /**
   * Fired when the user presses the previous track button.
   **/
  RemotePrevious = 'remote-previous',
  /**
   * Fired when the user presses the jump forward button.
   **/
  RemoteJumpForward = 'remote-jump-forward',
  /**
   * Fired when the user presses the jump backward button.
   **/
  RemoteJumpBackward = 'remote-jump-backward',
  /**
   * Fired when the user changes the position of the timeline.
   **/
  RemoteSeek = 'remote-seek',
  /**
   * Fired when the user changes the rating for the track remotely.
   **/
  RemoteSetRating = 'remote-set-rating',
  /**
   * Fired when the app needs to handle an audio interruption.
   **/
  RemoteDuck = 'remote-duck',
  /**
   * (iOS only) Fired when the user presses the like button in the now playing
   * center.
   **/
  RemoteLike = 'remote-like',
  /**
   * (iOS only) Fired when the user presses the dislike button in the now playing
   * center.
   **/
  RemoteDislike = 'remote-dislike',
  /** (iOS only) Fired when the user presses the bookmark button in the now
   * playing center.
   **/
  RemoteBookmark = 'remote-bookmark',
  /**
   * Fired when the user taps a playable browse item in Android Auto or
   * CarPlay.
   **/
  RemotePlayId = 'remote-play-id',
  /**
   * (Android only) Fired when the user searches for a track (usually voice search).
   **/
  RemotePlaySearch = 'remote-play-search',
  /**
   * (Android only) Fired when the user presses the skip button.
   **/
  RemoteSkip = 'remote-skip',
  /** (iOS only) Fired when chapter metadata is received.
   **/
  MetadataChapterReceived = 'metadata-chapter-received',
  /**
   * Fired when metadata is received at a specific time in the audio.
   **/
  MetadataTimedReceived = 'metadata-timed-received',
  /**
   * Fired when common (static) metadata is received.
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
   * Fired when a connected media browse client (Android Auto or CarPlay)
   * requests the children of a browse-tree node. Most apps consume this
   * indirectly via `TrackPlayer.setBrowseTree` which installs a
   * resolver-wrapper listener; advanced apps can listen directly and reply
   * via the internal `provideBrowseChildren` IPC method.
   *
   * Payload: {@link BrowseChildrenRequestedEvent}
   **/
  BrowseChildrenRequested = 'browse-children-requested',
  /**
   * Fired once per connection when an in-car surface starts browsing the
   * app: a media browser client (Android Auto) asks the browser service for
   * its root, or a CarPlay interface controller connects. Refresh your
   * browse content and call `setBrowseTree` again.
   *
   * Payload: {@link BrowseRefreshRequestedEvent}
   **/
  BrowseRefreshRequested = 'browse-refresh-requested',
  /**
   * Fired whenever the active audio output route changes — user plugs
   * in headphones, Bluetooth speaker auto-connects, AirPlay route is
   * picked from the system route picker, CarPlay session starts, etc.
   *
   * Use this to keep a "currently playing on..." UI in sync, or to
   * pause when the user yanks their headphones out (the system already
   * does this on iOS, but Android leaves it up to the app).
   *
   * Payload: {@link AudioRouteChangedEvent}
   */
  AudioRouteChanged = 'audio-route-changed',
}
