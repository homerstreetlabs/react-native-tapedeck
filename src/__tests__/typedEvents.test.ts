/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for Section 4.A1.c — Typed events (NativeEventEmitter -> DeviceEventEmitter).
//
// Verifies the behind-the-scenes migration off `NativeEventEmitter`:
//   - `addEventListener` subscribes via `DeviceEventEmitter` (the
//     bridgeless-clean primitive), not `NativeEventEmitter`.
//   - It still calls the TurboModule's `addListener` / `removeListeners`
//     ref-count hooks for parity with the previous behavior.
//   - The returned subscription's `.remove()` detaches the listener AND
//     decrements the ref count exactly once (idempotent).
//   - Compile-time payload typing flows through `EventPayloadByEvent`.
//   - The legacy `NativeEventEmitter` constructor is not invoked.

jest.mock('react-native', () => {
  const mockListenerStore = new Map<string, Set<(...args: any[]) => void>>();
  const mockDeviceAddListener = jest.fn(
    (event: string, listener: (...args: any[]) => void) => {
      if (!mockListenerStore.has(event))
        mockListenerStore.set(event, new Set());
      mockListenerStore.get(event)!.add(listener);
      return {
        remove: () => mockListenerStore.get(event)?.delete(listener),
      };
    }
  );
  const mockNativeEmitterCtor = jest.fn().mockImplementation(() => ({
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  }));
  const mockNative = {
    setupPlayer: jest.fn(async () => undefined),
    play: jest.fn(async () => undefined),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getConstants: () => ({}),
  };
  return {
    __mockNative: mockNative,
    __mockListenerStore: mockListenerStore,
    __mockDeviceAddListener: mockDeviceAddListener,
    __mockNativeEmitterCtor: mockNativeEmitterCtor,
    TurboModuleRegistry: {
      getEnforcing: jest.fn(() => mockNative),
      get: jest.fn(() => mockNative),
    },
    DeviceEventEmitter: { addListener: mockDeviceAddListener },
    NativeEventEmitter: mockNativeEmitterCtor,
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

const RN = require('react-native') as {
  __mockNative: {
    addListener: jest.Mock;
    removeListeners: jest.Mock;
  };
  __mockListenerStore: Map<string, Set<(...args: any[]) => void>>;
  __mockDeviceAddListener: jest.Mock;
  __mockNativeEmitterCtor: jest.Mock;
};

import { addEventListener } from '../trackPlayer';
import { Event } from '../constants/Event';
import type {
  EventPayloadByEvent,
  PlaybackProgressUpdatedEvent,
  PlaybackErrorEvent,
  PlayerEventListener,
} from '../interfaces';

describe('A.1.c — typed events via DeviceEventEmitter', () => {
  beforeEach(() => {
    RN.__mockListenerStore.clear();
    RN.__mockDeviceAddListener.mockClear();
    RN.__mockNative.addListener.mockClear();
    RN.__mockNative.removeListeners.mockClear();
  });

  it('does not construct a NativeEventEmitter at module load time', () => {
    // The legacy `new NativeEventEmitter(NativeTrackPlayer)` is gone — A.1.c
    // routes everything through `DeviceEventEmitter` directly. Importing the
    // module above must not have invoked the constructor.
    expect(RN.__mockNativeEmitterCtor).not.toHaveBeenCalled();
  });

  it('subscribes via DeviceEventEmitter, not NativeEventEmitter', () => {
    addEventListener(Event.PlaybackError, () => {});
    expect(RN.__mockDeviceAddListener).toHaveBeenCalledTimes(1);
    expect(RN.__mockDeviceAddListener).toHaveBeenCalledWith(
      Event.PlaybackError,
      expect.any(Function)
    );
  });

  it('increments the native listener ref count on subscribe', () => {
    addEventListener(Event.PlaybackError, () => {});
    expect(RN.__mockNative.addListener).toHaveBeenCalledWith(
      Event.PlaybackError
    );
    expect(RN.__mockNative.addListener).toHaveBeenCalledTimes(1);
  });

  it('decrements the native listener ref count on remove', () => {
    const sub = addEventListener(Event.PlaybackError, () => {});
    expect(RN.__mockNative.removeListeners).not.toHaveBeenCalled();
    sub.remove();
    expect(RN.__mockNative.removeListeners).toHaveBeenCalledWith(1);
  });

  it('makes .remove() idempotent (decrement at most once)', () => {
    const sub = addEventListener(Event.PlaybackError, () => {});
    sub.remove();
    sub.remove();
    sub.remove();
    expect(RN.__mockNative.removeListeners).toHaveBeenCalledTimes(1);
  });

  it('detaches the listener from DeviceEventEmitter on remove', () => {
    const handler = jest.fn();
    const sub = addEventListener(Event.PlaybackError, handler);
    // Simulate native dispatch.
    RN.__mockListenerStore
      .get(Event.PlaybackError)
      ?.forEach((l) => l({ message: 'oops' }));
    expect(handler).toHaveBeenCalledTimes(1);
    sub.remove();
    RN.__mockListenerStore
      .get(Event.PlaybackError)
      ?.forEach((l) => l({ message: 'oops' }));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('delivers the dispatched payload to the listener', () => {
    const handler = jest.fn();
    addEventListener(Event.PlaybackProgressUpdated, handler);
    const payload: PlaybackProgressUpdatedEvent = {
      position: 1.5,
      duration: 3.0,
      buffered: 2.0,
      track: 0,
    };
    RN.__mockListenerStore
      .get(Event.PlaybackProgressUpdated)
      ?.forEach((l) => l(payload));
    expect(handler).toHaveBeenCalledWith(payload);
  });

  it('preserves the EmitterSubscription-shaped return value', () => {
    const sub = addEventListener(Event.PlaybackError, () => {});
    expect(typeof sub.remove).toBe('function');
  });

  it('types the payload at the call site (compile-time check)', () => {
    // This block is purely a type-level assertion; it never runs (the
    // `false &&` guard short-circuits) but tsc still checks it. If a future
    // refactor regresses the typing of `addEventListener`, this test file
    // will fail to compile.
    if (false as boolean) {
      addEventListener(Event.PlaybackError, (event) => {
        const _typed: PlaybackErrorEvent = event;
        _typed;
      });
      addEventListener(Event.RemotePlay, () => {
        // Event with `never` payload — handler must take no args.
      });
      // Exhaustiveness sanity: every Event value resolves to a payload type
      // (or never) through the map; this would error if a key was missing.
      const _check: keyof EventPayloadByEvent = Event.PlaybackError;
      _check;
    }
    expect(true).toBe(true);
  });

  it('accepts an async listener and types it with PlayerEventListener', () => {
    if (false as boolean) {
      const onError: PlayerEventListener<Event.PlaybackError> = async (
        event
      ) => {
        const _typed: PlaybackErrorEvent = event;
        _typed;
      };
      addEventListener(Event.PlaybackError, onError);
      addEventListener(Event.RemotePlay, async () => {});
    }
    expect(true).toBe(true);
  });

  it('catches a rejected async listener and warns in development', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = new Error('listener failed');
    addEventListener(Event.PlaybackError, async () => {
      throw failure;
    });
    RN.__mockListenerStore
      .get(Event.PlaybackError)
      ?.forEach((l) => l({ message: 'oops' }));
    await new Promise((resolve) => setImmediate(resolve));
    expect(warn).toHaveBeenCalledWith(
      `A TrackPlayer listener for '${Event.PlaybackError}' rejected:`,
      failure
    );
    warn.mockRestore();
  });

  it('keeps two subscriptions of the same function independent', () => {
    const handler = jest.fn();
    const first = addEventListener(Event.PlaybackError, handler);
    addEventListener(Event.PlaybackError, handler);
    first.remove();
    RN.__mockListenerStore
      .get(Event.PlaybackError)
      ?.forEach((l) => l({ message: 'oops' }));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
