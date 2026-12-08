// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
export interface Progress {
  /**
   * The playback position of the current track in seconds.
   **/
  position: number;
  /** The duration of the current track in seconds.
   **/
  duration: number;
  /**
   * The buffered position of the current track in seconds.
   **/
  buffered: number;
}
