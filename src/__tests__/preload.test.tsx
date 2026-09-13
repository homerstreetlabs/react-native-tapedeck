/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for the JS-level Preloading API (Section 4.B3).
//
// These tests live entirely in JS-land — they verify option propagation,
// idempotency of repeated `preloadNext` calls, and the static typing of the
// new event payloads. Native behavior (AVPlayerItem warm-up on iOS, ExoPlayer
// load-control tuning on Android) is verified manually per the PR plan.
//
// B3 swap-in follow-up (2026-05-10): the actual `replaceCurrentItem` swap-in
// is unit-tested at the native layer via the `_testHandleCurrentItemChanged`
// hook on `PreloadSwapInController` (iOS) and
// the `PRELOAD_MAX_BUFFER_MS` / `PRELOAD_BACK_BUFFER_MS` constants on
// `Buffer.kt` (Android). Both sets of hooks/constants are gated DEBUG /
// `internal` so they don't widen the public API.

// Mock the TurboModule so importing the public API does not blow up under jest.
// jest.mock factories are hoisted above imports — we use a lazy holder so the
// module factory can resolve the mock without a forward reference error.
jest.mock('react-native', () => {
  const native = {
    setupPlayer: jest.fn(async (_opts: any) => undefined),
    preloadNext: jest.fn(async (_count: number) => undefined),
    cancelPreload: jest.fn(async () => undefined),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getConstants: () => ({}),
  };
  return {
    __mockNative: native,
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
    Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

// Pull the mock instance out via the test-only escape hatch.
const mockNative = (require('react-native') as any).__mockNative as {
  setupPlayer: jest.Mock;
  preloadNext: jest.Mock;
  cancelPreload: jest.Mock;
};

import { cancelPreload, preloadNext, setupPlayer } from '../trackPlayer';
import { Event } from '../constants/Event';
import type {
  EventPayloadByEvent,
  PreloadCompletedEvent,
  PreloadFailedEvent,
  PreloadProgressEvent,
} from '../interfaces';

describe('Preloading API (B3) — JS layer', () => {
  beforeEach(() => {
    mockNative.preloadNext.mockClear();
    mockNative.cancelPreload.mockClear();
    mockNative.setupPlayer.mockClear();
  });

  describe('preloadNext', () => {
    it('defaults count to 1 when called with no arguments', async () => {
      await preloadNext();
      expect(mockNative.preloadNext).toHaveBeenCalledWith(1);
    });

    it('forwards the requested count to the native module', async () => {
      await preloadNext(3);
      expect(mockNative.preloadNext).toHaveBeenCalledWith(3);
    });

    it('clamps negative counts to 0', async () => {
      await preloadNext(-2);
      expect(mockNative.preloadNext).toHaveBeenCalledWith(0);
    });

    it('floors fractional counts', async () => {
      await preloadNext(2.7);
      expect(mockNative.preloadNext).toHaveBeenCalledWith(2);
    });

    it('is idempotent — repeated calls re-issue the same hint without throwing', async () => {
      await preloadNext(2);
      await preloadNext(2);
      await preloadNext(2);
      expect(mockNative.preloadNext).toHaveBeenCalledTimes(3);
      // Every call uses the same arg — the native side dedupes per-track.
      mockNative.preloadNext.mock.calls.forEach((call) => {
        expect(call[0]).toBe(2);
      });
    });
  });

  describe('cancelPreload', () => {
    it('forwards to the native cancelPreload method', async () => {
      await cancelPreload();
      expect(mockNative.cancelPreload).toHaveBeenCalledTimes(1);
    });
  });

  describe('cellularPreload option propagation', () => {
    it('passes cellularPreload through setupPlayer to the native module', async () => {
      await setupPlayer({ cellularPreload: true });
      expect(mockNative.setupPlayer).toHaveBeenCalledWith(
        expect.objectContaining({ cellularPreload: true })
      );
    });

    it('omitting cellularPreload leaves the option unset (default = false on native)', async () => {
      // setupPlayer() runs native setup once per module, so load a fresh one.
      let freshSetupPlayer!: typeof setupPlayer;
      let native!: { setupPlayer: jest.Mock };
      jest.isolateModules(() => {
        freshSetupPlayer = require('../trackPlayer').setupPlayer;
        native = require('react-native').__mockNative;
      });
      await freshSetupPlayer({});
      const calls = native.setupPlayer.mock.calls;
      expect(calls.length).toBeGreaterThan(0);
      const call = calls[0]?.[0];
      expect(call).not.toHaveProperty('cellularPreload');
    });
  });

  describe('Event constants', () => {
    it('exposes the new preload events with the spec wire-format strings', () => {
      expect(Event.PreloadProgress).toBe('preload-progress');
      expect(Event.PreloadCompleted).toBe('preload-completed');
      expect(Event.PreloadFailed).toBe('preload-failed');
    });
  });

  describe('Event payload typing (compile-time)', () => {
    it('PreloadProgress payload requires trackIndex + bytesLoaded; bytesTotal optional', () => {
      const okMinimal: PreloadProgressEvent = { trackIndex: 0, bytesLoaded: 0 };
      const okFull: PreloadProgressEvent = {
        trackIndex: 1,
        bytesLoaded: 1024,
        bytesTotal: 4096,
      };
      expect(okMinimal.trackIndex).toBe(0);
      expect(okFull.bytesTotal).toBe(4096);
    });

    it('PreloadCompleted payload has trackIndex', () => {
      const e: PreloadCompletedEvent = { trackIndex: 2 };
      expect(e.trackIndex).toBe(2);
    });

    it('PreloadFailed payload carries reason and optional error', () => {
      const blocked: PreloadFailedEvent = {
        trackIndex: 0,
        reason: 'cellular-blocked',
      };
      const failed: PreloadFailedEvent = {
        trackIndex: 1,
        reason: 'network',
        error: 'timeout',
      };
      expect(blocked.reason).toBe('cellular-blocked');
      expect(failed.error).toBe('timeout');
    });

    it('EventPayloadByEvent maps preload events to the correct payload shapes', () => {
      // Compile-time: these assignments must type-check.
      const progress: EventPayloadByEvent[Event.PreloadProgress] = {
        trackIndex: 0,
        bytesLoaded: 100,
      };
      const completed: EventPayloadByEvent[Event.PreloadCompleted] = {
        trackIndex: 0,
      };
      const failed: EventPayloadByEvent[Event.PreloadFailed] = {
        trackIndex: 0,
        reason: 'cancelled',
      };
      expect(progress.bytesLoaded).toBe(100);
      expect(completed.trackIndex).toBe(0);
      expect(failed.reason).toBe('cancelled');
    });
  });
});
