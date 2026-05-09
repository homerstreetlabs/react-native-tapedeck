/**
 * Public type surface for the Chromecast (Google Cast) integration.
 *
 * The native side implements Android (feature C2) and iOS (feature C3).
 * On any platform where the Cast SDK is not present at build- or
 * runtime — Android with the Gradle flag off, iOS without the `Cast` Pod
 * subspec, or web — the implementation gracefully reports `'no-devices'`
 * rather than crash.
 */

/**
 * A discoverable Cast receiver on the local network.
 */
export interface CastDevice {
  /** Stable device identifier from the Cast framework. */
  id: string;
  /** Human-readable name as shown by the OS picker. */
  name: string;
  /** Device model name when reported by the framework (e.g. `Chromecast`). */
  modelName?: string;
}

/**
 * Connection state for the Cast subsystem.
 *
 * - `no-devices`: Cast SDK absent / disabled, or no receivers visible.
 * - `available`: at least one receiver is on-network but we are not connected.
 * - `connecting`: connection handshake in progress.
 * - `connected`: actively casting.
 */
export type CastState = 'no-devices' | 'available' | 'connecting' | 'connected';

/**
 * Payload for {@link Event.CastStateChanged}.
 */
export interface CastStateChangedEvent {
  state: CastState;
}

/**
 * Payload for {@link Event.CastDeviceConnected}.
 */
export interface CastDeviceConnectedEvent {
  device: CastDevice;
}

/**
 * Payload for {@link Event.CastDeviceDisconnected}.
 *
 * `device` may be `undefined` when we never observed which device we were
 * connected to (e.g. a fast disconnect during initial handshake).
 */
export interface CastDeviceDisconnectedEvent {
  device?: CastDevice;
}
