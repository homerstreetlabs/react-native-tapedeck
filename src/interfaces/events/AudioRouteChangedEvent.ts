import type { AudioOutputPort, AudioRouteChangeReason } from '../AudioRoute';

export interface AudioRouteChangedEvent {
  /**
   * Currently active output ports. Usually a single entry; multiple
   * entries are possible for split routes (e.g. simultaneous AirPlay
   * + built-in speaker).
   */
  outputs: AudioOutputPort[];
  /** Why the route changed. */
  reason: AudioRouteChangeReason;
}
