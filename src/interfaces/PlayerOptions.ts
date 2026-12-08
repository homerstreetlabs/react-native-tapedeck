// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type {
  AndroidAudioContentType,
  IOSCategory,
  IOSCategoryMode,
  IOSCategoryOptions,
} from '../constants';

export interface PlayerOptions {
  /**
   * Minimum duration of media that the player will attempt to buffer in seconds.
   *
   * Supported on Android & iOS.
   *
   * @throws Will throw on Android if min buffer is higher than max buffer.
   * @default 50
   */
  minBuffer?: number;
  /**
   * Maximum duration of media that the player will attempt to buffer in seconds.
   * Max buffer may not be lower than min buffer.
   *
   * Supported on Android only.
   *
   * @throws Will throw if max buffer is lower than min buffer.
   * @default 50
   */
  maxBuffer?: number;
  /**
   * Duration in seconds that should be kept in the buffer behind the current
   * playhead time.
   *
   * Supported on Android only.
   *
   * @default 0
   */
  backBuffer?: number;
  /**
   * Duration of media in seconds that must be buffered for playback to start or
   * resume following a user action such as a seek.
   *
   * Supported on Android only.
   *
   * @default 2.5
   */
  playBuffer?: number;
  /**
   * Maximum cache size in kilobytes.
   *
   * Supported on Android only.
   *
   * @default 0
   */
  maxCacheSize?: number;
  /**
   * [AVAudioSession.Category](https://developer.apple.com/documentation/avfoundation/avaudiosession/1616615-category)
   * for iOS. Sets on `play()`.
   */
  iosCategory?: IOSCategory;
  /**
   * (iOS only) The audio session mode, together with the audio session category,
   * indicates to the system how you intend to use audio in your app. You can use
   * a mode to configure the audio system for specific use cases such as video
   * recording, voice or video chat, or audio analysis.
   * Sets on `play()`.
   *
   * See https://developer.apple.com/documentation/avfoundation/avaudiosession/1616508-mode
   */
  iosCategoryMode?: IOSCategoryMode;
  /**
   * [AVAudioSession.CategoryOptions](https://developer.apple.com/documentation/avfoundation/avaudiosession/1616503-categoryoptions) for iOS.
   * Sets on `play()`.
   */
  iosCategoryOptions?: IOSCategoryOptions[];
  /**
   * (Android only) The audio content type indicates to the android system how
   * you intend to use audio in your app.
   *
   * With `autoHandleInterruptions: true` and
   * `androidAudioContentType: AndroidAudioContentType.Speech`, the audio will be
   * paused during short interruptions, such as when a message arrives.
   * Otherwise the playback volume is reduced while the notification is playing.
   *
   * @default AndroidAudioContentType.Music
   */
  androidAudioContentType?: AndroidAudioContentType;
  /**
   * Indicates whether the player should automatically update now playing metadata data in control center / notification.
   * Defaults to `true`.
   */
  autoUpdateMetadata?: boolean;
  /**
   * Indicates whether the player should automatically handle audio interruptions.
   * Defaults to `false`.
   */
  autoHandleInterruptions?: boolean;
  /**
   * If `true`, `preloadNext()` is allowed to fetch over a metered (cellular)
   * connection. When `false` (the default), preloads on metered networks are
   * skipped and a `PreloadFailed` event with reason `'cellular-blocked'` is
   * emitted for each affected track index.
   *
   * **App Store note.** Silently fetching audio over cellular without user
   * consent is a known App Store review risk. Apps shipping this option set to
   * `true` should expose user-facing settings and disclosure copy. Defaults to
   * `false`.
   *
   * Supported on Android and iOS. No-op on web.
   *
   * @default false
   */
  cellularPreload?: boolean;
  /**
   * What a live stream should do when playback resumes.
   *
   * - `'position'` (default) — resume from wherever playback left off.
   *   For a live stream that means you stay behind the live edge by
   *   however long you were paused.
   * - `'live-edge'` — snap back to the current live point on every
   *   play, so resuming a radio station gives you what's on air now
   *   rather than replaying buffered audio.
   *
   * Only tracks marked {@link TrackMetadataBase.isLiveStream} are
   * affected; on-demand tracks always resume by position. On Android the
   * stream must also report a live window. The one exception is Android,
   * where `play()` or `setPlayWhenReady(true)` after `stop()` restarts a
   * live window at its live edge whether or not the track is marked.
   *
   * `play()` and `setPlayWhenReady(true)` snap, except on Android while
   * casting. The Android notification,
   * Android Auto, and web media keys snap without your code. Lock screen,
   * Control Center, CarPlay, headset and Bluetooth commands snap when the
   * player carries out the play command itself, which it does when your
   * app has no `RemotePlay` listener. With a listener, they snap when the
   * listener calls `play()` or `setPlayWhenReady(true)`. When iOS
   * resumes playback on its own after an interruption, it does not snap.
   *
   * The two calls are not interchangeable on an empty queue. `play()` does
   * nothing on iOS and web, while `setPlayWhenReady(true)` still latches
   * `playWhenReady` on iOS and Android, and web ignores it. On Android while
   * casting, both calls go to the receiver, so the next `add()` does not start
   * playing.
   *
   * Call {@link seekToLiveEdge} instead if you want to snap to the
   * live edge on demand without changing resume behaviour.
   *
   * Supported on Android, iOS and web.
   *
   * @default 'position'
   */
  liveResumeBehavior?: LiveResumeBehavior;
}

/** @see PlayerOptions.liveResumeBehavior */
export type LiveResumeBehavior = 'position' | 'live-edge';
