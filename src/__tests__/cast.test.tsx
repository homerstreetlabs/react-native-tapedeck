// Tests for the Cast (Chromecast) JS surface — feature C2.
//
// We can only verify the JS-side behavior here. End-to-end discovery /
// connect against a real Chromecast device requires hardware on the same
// LAN and is documented as a manual verification step in the PR.

import type {
  CastDeviceConnectedEvent,
  CastDeviceDisconnectedEvent,
  CastState,
  CastStateChangedEvent,
} from '../interfaces/Cast';
import type { EventPayloadByEvent } from '../interfaces/events';

// Mock the TurboModule so we can simulate the SDK-absent runtime path.
jest.mock('../NativeTrackPlayer', () => ({
  __esModule: true,
  Constants: {},
  default: {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    castGetState: undefined,
    castGetDevices: undefined,
    castConnect: undefined,
    castDisconnect: undefined,
  },
}));

import { Event } from '../constants/Event';
import {
  castGetState,
  castGetDevices,
  castConnect,
  castDisconnect,
} from '../trackPlayer';

describe('Cast — SDK-absent fallback path', () => {
  it("castGetState resolves to 'no-devices' when the native methods are missing", async () => {
    await expect(castGetState()).resolves.toBe('no-devices');
  });

  it('castGetDevices resolves to an empty array when the native methods are missing', async () => {
    await expect(castGetDevices()).resolves.toEqual([]);
  });

  it('castConnect rejects with a clear message when the SDK is unavailable', async () => {
    await expect(castConnect('any-id')).rejects.toThrow(
      /Cast SDK is not available/i
    );
  });

  it('castDisconnect resolves quietly when the SDK is unavailable', async () => {
    await expect(castDisconnect()).resolves.toBeUndefined();
  });
});

describe('Cast — iOS SDK-present-but-no-devices fallback (feature C3)', () => {
  // Mirror of the Android SDK-absent test, but for the iOS path where the
  // Cast subspec is linked and the bridge is wired up, yet there's no
  // Cast receiver on the local network. This is the same shape that
  // `RNTPCastBridge.getState()` returns when `GCKCastContext`'s
  // `castState` is `GCKCastStateNoDevicesAvailable`.
  //
  // We mutate the existing NativeTrackPlayer mock in place rather than
  // re-mocking, because the `react-native` setup.js can't be cleanly
  // re-required mid-test (it depends on internal __mocks__ paths).
  const NativeTrackPlayer = jest.requireMock('../NativeTrackPlayer').default;

  beforeAll(() => {
    NativeTrackPlayer.castGetState = jest.fn().mockResolvedValue('no-devices');
    NativeTrackPlayer.castGetDevices = jest.fn().mockResolvedValue([]);
    NativeTrackPlayer.castConnect = jest.fn();
    NativeTrackPlayer.castDisconnect = jest.fn().mockResolvedValue(undefined);
  });

  afterAll(() => {
    NativeTrackPlayer.castGetState = undefined;
    NativeTrackPlayer.castGetDevices = undefined;
    NativeTrackPlayer.castConnect = undefined;
    NativeTrackPlayer.castDisconnect = undefined;
  });

  it("castGetState resolves to 'no-devices' on iOS when no Cast receivers are visible", async () => {
    await expect(castGetState()).resolves.toBe('no-devices');
  });

  it('castGetDevices resolves to an empty array on iOS when no Cast receivers are visible', async () => {
    await expect(castGetDevices()).resolves.toEqual([]);
  });

  it('castDisconnect resolves quietly on iOS when not connected', async () => {
    await expect(castDisconnect()).resolves.toBeUndefined();
  });
});

describe('Cast — Event payload typing', () => {
  // These tests are 100% type-driven: the assertions are that the Event
  // enum keys are tied to the right payload shapes via EventPayloadByEvent.
  // If someone later breaks the registration (e.g. forgets to add
  // CastStateChanged), this test will fail at compile time.

  it('Event.CastStateChanged maps to CastStateChangedEvent', () => {
    type Mapped = EventPayloadByEvent[Event.CastStateChanged];
    const sample: Mapped = { state: 'available' };
    const states: CastState[] = [
      'no-devices',
      'available',
      'connecting',
      'connected',
    ];
    expect(states).toContain(sample.state);
    // Compile-time check: assignable both directions.
    const _alsoMapped: CastStateChangedEvent = sample;
    expect(_alsoMapped.state).toBe('available');
  });

  it('Event.CastDeviceConnected maps to CastDeviceConnectedEvent', () => {
    type Mapped = EventPayloadByEvent[Event.CastDeviceConnected];
    const sample: Mapped = {
      device: { id: 'abc', name: 'Living Room', modelName: 'Chromecast' },
    };
    const _alsoMapped: CastDeviceConnectedEvent = sample;
    expect(_alsoMapped.device.id).toBe('abc');
  });

  it('Event.CastDeviceDisconnected maps to CastDeviceDisconnectedEvent', () => {
    type Mapped = EventPayloadByEvent[Event.CastDeviceDisconnected];
    const sample: Mapped = {};
    const _alsoMapped: CastDeviceDisconnectedEvent = sample;
    expect(_alsoMapped.device).toBeUndefined();
  });

  it('exposes the new event names with the spec-required string values', () => {
    expect(Event.CastStateChanged).toBe('cast-state-changed');
    expect(Event.CastDeviceConnected).toBe('cast-device-connected');
    expect(Event.CastDeviceDisconnected).toBe('cast-device-disconnected');
  });
});

describe('Cast — C2 handoff: public TS surface is unchanged', () => {
  // The C2 follow-up (Android playback handoff) deliberately adds NO new
  // public TS API. Local commands (play/pause/seek/skip/setPlayWhenReady)
  // are routed to the receiver natively when a Cast session is active —
  // JS callers don't have to opt in. This test pins that contract so a
  // future PR doesn't accidentally add a new public method without
  // updating the spec.
  const trackPlayerExports = jest.requireActual('../trackPlayer');

  it('has not added a new top-level cast* function beyond the four C2 spec methods', () => {
    const castFnNames = Object.keys(trackPlayerExports)
      .filter((name) => name.startsWith('cast'))
      .sort();
    expect(castFnNames).toEqual([
      'castConnect',
      'castDisconnect',
      'castGetDevices',
      'castGetState',
    ]);
  });
});
