// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import type { AppKilledPlaybackBehavior } from '../constants';

export interface AndroidOptions {
  /**
   * Whether the audio playback notification is also removed when the playback
   * stops. **If `stoppingAppPausesPlayback` is set to false, this will be
   * ignored.**
   */
  appKilledPlaybackBehavior?: AppKilledPlaybackBehavior;

  /**
   * Whether the remote-duck event will be triggered on every interruption
   */
  alwaysPauseOnInterruption?: boolean;

  /**
   * Time in seconds that the service stays in the foreground after playback
   * pauses, stops, fails, or ends. If playback resumes within this period, the
   * service stays in the foreground. After it, the notification becomes
   * dismissible and the system can stop the service.
   * Defaults to 600 seconds. Larger values are clamped to 600, and `0` leaves
   * the foreground as soon as playback pauses. Fractions are truncated to whole
   * seconds. The value stays in effect when a later `updateOptions` call omits
   * it, and a new value does not change a period that is already running.
   */
  stopForegroundGracePeriod?: number;

  /**
   * https://developer.android.com/media/media3/exoplayer/track-selection#audioOffload
   */
  audioOffload?: boolean;

  /**
   * enables exoplayer's skipSilence parser
   * @default false
   */
  androidSkipSilence?: boolean;

  /**
   * enables exoplayer's shuffle mode
   * @default false
   */
  shuffle?: boolean;
}
