// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { Capability, RatingType } from '../constants';
import type { AndroidOptions } from './AndroidOptions';
import type { FeedbackOptions } from './FeedbackOptions';

export interface UpdateOptions {
  android?: AndroidOptions;
  ratingType?: RatingType;
  forwardJumpInterval?: number;
  backwardJumpInterval?: number;
  progressUpdateEventInterval?: number; // in seconds

  // ios
  likeOptions?: FeedbackOptions;
  dislikeOptions?: FeedbackOptions;
  bookmarkOptions?: FeedbackOptions;

  capabilities?: Capability[];

  // android
  notificationCapabilities?: Capability[];

  color?: number;

  /**
   * (iOS only) Re-route the system next/previous track commands to
   * seek forward/backward by `forwardJumpInterval` /
   * `backwardJumpInterval` instead of emitting
   * {@link Event.RemoteNext} / {@link Event.RemotePrevious}.
   *
   * Useful for podcast / audiobook / single-stream apps where the
   * AirPods double-press (next) and triple-press (previous) gestures
   * — which iOS hard-wires to `MPRemoteCommandCenter.nextTrackCommand`
   * and `.previousTrackCommand` — should jump within the current
   * episode rather than change tracks. The lock-screen UI still shows
   * next/previous arrows (iOS does not let us re-skin those), so apps
   * that want the actual skip arrows on the lock screen should
   * additionally swap `Capability.SkipToNext`/`SkipToPrevious` for
   * `Capability.JumpForward`/`JumpBackward` in their `capabilities`
   * list.
   *
   * The player makes the jump itself only when the app has no listener
   * for {@link Event.RemoteJumpForward} / {@link Event.RemoteJumpBackward}.
   * With a listener, the listener does the seek.
   *
   * Default: `false` (next/previous send `RemoteNext`/`RemotePrevious`,
   * the right default for music / queue-driven apps).
   */
  iosNextPreviousCommandsSkip?: boolean;

  /**
   * When `true` (default), stream-driven metadata (ICY for radio, ID3
   * for podcasts, and the common-metadata payload AVFoundation /
   * ExoPlayer extracts) is merged into the active queue item in place
   * and the merged view is pushed to the system UI surfaces (lock
   * screen, notification, CarPlay, Android Auto). A
   * {@link Event.MediaMetadataChanged} event fires on each merge.
   *
   * Set to `false` to opt out — the raw
   * {@link Event.MetadataCommonReceived} / {@link Event.MetadataTimedReceived}
   * events still fire so you can do your own merging or scrobble the
   * unmodified payload, but the library will not touch the active
   * track or the system UI on its own.
   */
  mergeStreamMetadata?: boolean;
}
