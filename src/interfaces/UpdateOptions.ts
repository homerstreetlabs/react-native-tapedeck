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
