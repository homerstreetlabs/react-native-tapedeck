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
  let progress: { position: number; duration: number; buffered: number } = {
    position: 0,
    duration: 0,
    buffered: 0,
  };
  let queue: object[] = [];
  let playing = false;
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    getPlayWhenReady: jest.fn(() => pwr),
    setPlayWhenReady: jest.fn(async (next: boolean) => {
      pwr = next;
      return next;
    }),
    getActiveTrackIndex: jest.fn(() => activeIdx),
    getProgress: jest.fn(() => ({ ...progress })),
    getQueue: jest.fn(() => queue.slice()),
    isPlaying: jest.fn(() => playing),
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
    __setMockProgress: (v: {
      position: number;
      duration: number;
      buffered: number;
    }) => {
      progress = v;
    },
    __setMockQueue: (v: object[]) => {
      queue = v;
    },
    __setMockIsPlaying: (v: boolean) => {
      playing = v;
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
import {
  getActiveTrackIndex,
  getPlayWhenReady,
  getProgress,
  getQueue,
  isPlaying,
} from '../trackPlayer';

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

  describe('getProgress', () => {
    it('returns a Progress object synchronously (not a Promise)', () => {
      RN.__setMockProgress({ position: 12.5, duration: 180.3, buffered: 30 });
      const result = getProgress();
      expect(result).toEqual({
        position: 12.5,
        duration: 180.3,
        buffered: 30,
      });
      expect(result).not.toHaveProperty('then');
    });

    it('reflects updates to the mirrored progress between calls', () => {
      RN.__setMockProgress({ position: 1, duration: 100, buffered: 5 });
      expect(getProgress().position).toBe(1);
      RN.__setMockProgress({ position: 99, duration: 100, buffered: 100 });
      expect(getProgress().position).toBe(99);
    });
  });

  describe('getQueue', () => {
    it('returns an array synchronously (not a Promise)', () => {
      RN.__setMockQueue([
        { url: 'a', title: 'A' },
        { url: 'b', title: 'B' },
      ]);
      const result = getQueue();
      expect(Array.isArray(result)).toBe(true);
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({ url: 'a', title: 'A' });
      expect(result).not.toHaveProperty('then');
    });

    it('returns an empty array when the queue is empty', () => {
      RN.__setMockQueue([]);
      expect(getQueue()).toEqual([]);
    });
  });

  describe('isPlaying', () => {
    it('returns a primitive boolean (not a Promise)', () => {
      RN.__setMockIsPlaying(true);
      const result = isPlaying();
      expect(typeof result).toBe('boolean');
      expect(result).toBe(true);
      expect(result).not.toHaveProperty('then');
    });

    it('flips with the mirrored state', () => {
      RN.__setMockIsPlaying(false);
      expect(isPlaying()).toBe(false);
      RN.__setMockIsPlaying(true);
      expect(isPlaying()).toBe(true);
    });
  });
});
