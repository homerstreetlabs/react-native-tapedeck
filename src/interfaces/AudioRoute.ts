/**
 * Types for the audio routing API: discover which output device is
 * currently active (AirPlay speaker, Bluetooth headphones, CarPlay,
 * etc.) and react to route changes.
 *
 * See `Event.AudioRouteChanged`, `getAudioRoute()`, and
 * `getAudioRouteAsync()` in `trackPlayer.ts`.
 */

/**
 * Normalized output-port category. Cross-platform: maps from
 * `AVAudioSessionPort` on iOS and `AudioDeviceInfo.type` on Android.
 * Use this for icon/label decisions in your routing UI.
 */
export type AudioOutputPortType =
  /** Built-in loudspeaker (iPhone bottom speaker, Android internal). */
  | 'builtInSpeaker'
  /** Built-in earpiece (the receiver you hold to your ear on calls). */
  | 'builtInReceiver'
  /** Wired headphones (3.5mm jack, USB-C wired buds). */
  | 'headphones'
  /** Bluetooth A2DP — high-quality stereo audio (most BT headphones, BT speakers). */
  | 'bluetoothA2DP'
  /** Bluetooth HFP — low-quality mono handsfree (calls only). */
  | 'bluetoothHFP'
  /** Bluetooth LE Audio (LC3 codec; iOS 16+, Android 13+). */
  | 'bluetoothLE'
  /** AirPlay receiver (HomePod, Apple TV, AirPlay-enabled speakers). */
  | 'airPlay'
  /** CarPlay or Android Auto head unit. */
  | 'carAudio'
  /** USB audio device (USB DAC, USB headset). */
  | 'usbAudio'
  /** HDMI output. */
  | 'hdmi'
  /** Line out (3.5mm line-out, RCA, etc.). */
  | 'lineOut'
  /** Anything we don't recognise — surface as a generic device. */
  | 'other';

export interface AudioOutputPort {
  /**
   * Stable unique identifier for this device. On iOS this is
   * `AVAudioSessionPortDescription.uid`; on Android it's the
   * `AudioDeviceInfo.id` rendered as a string.
   */
  uid: string;
  /**
   * Human-readable device name — e.g. "AirPods Pro", "Living Room
   * HomePod", "MacBook Air". Suitable for displaying in UI.
   */
  name: string;
  /** Normalized port category. */
  type: AudioOutputPortType;
  /**
   * True for every entry in the `outputs` array of an
   * {@link AudioRouteChangedEvent} or `getAudioRoute()` result.
   * Reserved for symmetry with a future inputs API.
   */
  isActive: boolean;
}

/**
 * Why the active route changed. Mirrors the union of
 * `AVAudioSession.RouteChangeReason` (iOS) and the synthetic reasons
 * we derive from `AudioDeviceCallback` (Android).
 */
export type AudioRouteChangeReason =
  | 'unknown'
  /** A new device became available (user plugged in / BT auto-connected). */
  | 'newDeviceAvailable'
  /** The previously active device went away (unplug, BT disconnect). */
  | 'oldDeviceUnavailable'
  /** The audio session category changed. iOS-only signal in practice. */
  | 'categoryChange'
  /** The app explicitly overrode the route (e.g. forced speakerphone). */
  | 'override'
  /** Device woke from sleep; iOS re-evaluates the route. */
  | 'wakeFromSleep'
  /** No suitable route exists for the current category. */
  | 'noSuitableRouteForCategory'
  /** Same physical route, but properties (sample rate, channels) changed. */
  | 'routeConfigurationChange';
