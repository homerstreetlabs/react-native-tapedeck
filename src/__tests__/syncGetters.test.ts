/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for Section 4.A1.a — Synchronous TurboModule getters.
//
// These tests mock the TurboModule with synchronous return values and assert
// that the JS wrappers in `src/trackPlayer.ts` return the value directly
// (not a Promise). The native sync delivery (JSI on iOS, blockingSynchronous
// on Android) is verified manually per the PR plan.

jest.mock('react-native', () => {
  let pwr = false;
  let activeIdx: number | null = null;
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    getPlayWhenReady: jest.fn(() => pwr),
    setPlayWhenReady: jest.fn(async (next: boolean) => {
      pwr = next;
      return next;
    }),
    getActiveTrackIndex: jest.fn(() => activeIdx),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getConstants: () => ({}),
  };
  return {
    __mockNative: native,
    __setMockPwr: (v: boolean) => {
      pwr = v;
    },
    __setMockActiveIdx: (v: number | null) => {
      activeIdx = v;
    },
    TurboModuleRegistry: {
      getEnforcing: jest.fn(() => native),
      get: jest.fn(() => native),
    },
    NativeEventEmitter: jest.fn().mockImplementation(() => ({
      addListener: jest.fn(() => ({ remove: jest.fn() })),
      removeAllListeners: jest.fn(),
    })),
    // A.1.c: `addEventListener` now subscribes via `DeviceEventEmitter`.
    DeviceEventEmitter: {
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    Platform: { OS: 'ios', select: (objs: any) => objs.ios },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

const RN = require('react-native');
import { getPlayWhenReady, getActiveTrackIndex } from '../trackPlayer';

describe('A.1.a — synchronous TurboModule getters', () => {
  beforeEach(() => {
    RN.__setMockPwr(false);
    RN.__setMockActiveIdx(null);
  });

  describe('getPlayWhenReady', () => {
    it('returns a primitive boolean (not a Promise)', () => {
      const result = getPlayWhenReady();
      expect(typeof result).toBe('boolean');
      // The whole point of A.1.a: sync return, no Promise tick.
      expect(result).not.toHaveProperty('then');
    });

    it('reflects the latest mocked value synchronously', () => {
      RN.__setMockPwr(true);
      expect(getPlayWhenReady()).toBe(true);
      RN.__setMockPwr(false);
      expect(getPlayWhenReady()).toBe(false);
    });

    it('calls the underlying TurboModule method exactly once per call', () => {
      RN.__mockNative.getPlayWhenReady.mockClear();
      getPlayWhenReady();
      getPlayWhenReady();
      expect(RN.__mockNative.getPlayWhenReady).toHaveBeenCalledTimes(2);
    });
  });

  describe('getActiveTrackIndex', () => {
    it('returns a primitive number when there is an active track', () => {
      RN.__setMockActiveIdx(2);
      const result = getActiveTrackIndex();
      expect(typeof result).toBe('number');
      expect(result).toBe(2);
    });

    it('returns undefined when there is no active track', () => {
      RN.__setMockActiveIdx(null);
      expect(getActiveTrackIndex()).toBeUndefined();
    });

    it('does not return a Promise', () => {
      RN.__setMockActiveIdx(1);
      const result = getActiveTrackIndex();
      expect(result).not.toHaveProperty('then');
    });

    it('coerces native `null` to JS `undefined` (legacy wrapper shape)', () => {
      // Spec returns `number | null`; wrapper exposes `number | undefined` to
      // preserve the historical TS surface for non-await callers.
      RN.__setMockActiveIdx(null);
      const result = getActiveTrackIndex();
      expect(result).toBeUndefined();
    });
  });
});
