/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for the Progress Sync scheduler + public API surface.
//
// We mock the native TurboModule (just the three progressSync*
// methods + the listener plumbing) and `global.fetch`, then exercise
// the JS scheduler end-to-end: subscription, interval throttling,
// flush-on-demand, retry-on-failure, native-cache lookup.

jest.useFakeTimers();

jest.mock('react-native', () => {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const addListener = jest.fn(
    (event: string, listener: (...args: any[]) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
      return { remove: () => listeners.get(event)?.delete(listener) };
    }
  );
  const emit = (event: string, payload: any) => {
    listeners.get(event)?.forEach((l) => l(payload));
  };
  const store = new Map<string, any>();
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getConstants: () => ({}),
    progressSyncPersist: jest.fn(
      async (trackId: string, positionSec: number, durationSec: number) => {
        store.set(trackId, {
          positionSec,
          durationSec,
          updatedAt: Date.now(),
        });
      }
    ),
    progressSyncGetPersisted: jest.fn(async (trackId: string) => {
      return store.get(trackId) ?? null;
    }),
    progressSyncClearPersisted: jest.fn(async (trackId: string | null) => {
      if (trackId === null) {
        store.clear();
        return;
      }
      store.delete(trackId);
    }),
  };
  return {
    __mockNative: native,
    __mockEmit: emit,
    __mockListeners: listeners,
    __mockStore: store,
    TurboModuleRegistry: {
      getEnforcing: jest.fn(() => native),
      get: jest.fn(() => native),
    },
    NativeEventEmitter: jest.fn().mockImplementation(() => ({
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    })),
    DeviceEventEmitter: { addListener },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

import { Event } from '../constants';
import {
  clearLastKnownPosition,
  configureProgressSync,
  flushProgressSync,
  getLastKnownPosition,
} from '../trackPlayer';
import { _internal } from '../progressSync';

const RN = jest.requireMock('react-native') as {
  __mockEmit: (event: string, payload: any) => void;
  __mockNative: {
    progressSyncPersist: jest.Mock;
    progressSyncGetPersisted: jest.Mock;
    progressSyncClearPersisted: jest.Mock;
  };
  __mockStore: Map<string, any>;
};

const TRACK_ID = 'episode-42';
const ACTIVE_TRACK = { url: 'https://x/y.mp3', mediaId: TRACK_ID };

describe('Progress Sync', () => {
  beforeEach(() => {
    _internal.teardown();
    RN.__mockNative.progressSyncPersist.mockClear();
    RN.__mockNative.progressSyncGetPersisted.mockClear();
    RN.__mockNative.progressSyncClearPersisted.mockClear();
    RN.__mockStore.clear();
    (global as any).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
    }));
  });

  afterEach(() => {
    _internal.teardown();
  });

  describe('configureProgressSync', () => {
    it('throws on missing endpoint', async () => {
      await expect(
        configureProgressSync({ endpoint: '' as unknown as string })
      ).rejects.toThrow(/endpoint/);
    });

    it('starts the scheduler and exposes isActive=true', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
      });
      expect(_internal.isActive()).toBe(true);
    });

    it('null tears down the scheduler', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
      });
      expect(_internal.isActive()).toBe(true);
      await configureProgressSync(null);
      expect(_internal.isActive()).toBe(false);
    });
  });

  describe('persistence on each progress tick', () => {
    it('writes positionSec/durationSec to the native cache', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
      });
      RN.__mockEmit(Event.PlaybackActiveTrackChanged, {
        lastPosition: 0,
        index: 0,
        track: ACTIVE_TRACK,
      });
      RN.__mockEmit(Event.PlaybackProgressUpdated, {
        position: 12.5,
        duration: 180,
        buffered: 30,
        track: 0,
      });
      // The persist call is fire-and-forget on the progress callback,
      // so flush the microtask queue:
      await Promise.resolve();
      expect(RN.__mockNative.progressSyncPersist).toHaveBeenCalledWith(
        TRACK_ID,
        12.5,
        180
      );
    });
  });

  describe('throttled POST', () => {
    it('does not POST until the interval has elapsed', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
        intervalMs: 30_000,
      });
      RN.__mockEmit(Event.PlaybackActiveTrackChanged, {
        lastPosition: 0,
        track: ACTIVE_TRACK,
      });
      RN.__mockEmit(Event.PlaybackProgressUpdated, {
        position: 1,
        duration: 100,
        buffered: 5,
      });
      // Less than intervalMs elapsed → no POST.
      jest.advanceTimersByTime(5_000);
      expect((global as any).fetch).not.toHaveBeenCalled();
    });

    it('POSTs once after the interval elapses', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
        intervalMs: 30_000,
      });
      RN.__mockEmit(Event.PlaybackActiveTrackChanged, {
        lastPosition: 0,
        track: ACTIVE_TRACK,
      });
      RN.__mockEmit(Event.PlaybackProgressUpdated, {
        position: 10,
        duration: 100,
        buffered: 20,
      });
      jest.advanceTimersByTime(30_000);
      // Let the async maybePost resolve.
      await Promise.resolve();
      await Promise.resolve();
      expect((global as any).fetch).toHaveBeenCalledTimes(1);
      const [url, init] = (global as any).fetch.mock.calls[0];
      expect(url).toBe('https://example.com/progress');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body);
      expect(body.trackId).toBe(TRACK_ID);
      expect(body.positionSec).toBe(10);
      expect(body.durationSec).toBe(100);
    });
  });

  describe('flushProgressSync', () => {
    it('forces an immediate POST, bypassing the interval throttle', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
        intervalMs: 30_000,
      });
      RN.__mockEmit(Event.PlaybackActiveTrackChanged, {
        lastPosition: 0,
        track: ACTIVE_TRACK,
      });
      RN.__mockEmit(Event.PlaybackProgressUpdated, {
        position: 7,
        duration: 100,
        buffered: 12,
      });
      await flushProgressSync();
      expect((global as any).fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('headers + content-type', () => {
    it('adds Content-Type: application/json and merges configured headers', async () => {
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
        headers: { 'Authorization': 'Bearer abc', 'X-App': 'demo' },
        intervalMs: 1_000,
      });
      RN.__mockEmit(Event.PlaybackActiveTrackChanged, {
        lastPosition: 0,
        track: ACTIVE_TRACK,
      });
      RN.__mockEmit(Event.PlaybackProgressUpdated, {
        position: 3,
        duration: 100,
        buffered: 10,
      });
      await flushProgressSync();
      const [, init] = (global as any).fetch.mock.calls[0];
      expect(init.headers).toMatchObject({
        'Content-Type': 'application/json',
        'Authorization': 'Bearer abc',
        'X-App': 'demo',
      });
    });
  });

  describe('public API: getLastKnownPosition / clearLastKnownPosition', () => {
    it('returns the persisted entry parsed into PersistedProgress', async () => {
      RN.__mockStore.set(TRACK_ID, {
        positionSec: 99,
        durationSec: 200,
        updatedAt: 12345,
      });
      const got = await getLastKnownPosition(TRACK_ID);
      expect(got).toEqual({
        positionSec: 99,
        durationSec: 200,
        updatedAt: 12345,
      });
    });

    it('returns null when no entry exists', async () => {
      expect(await getLastKnownPosition('nope')).toBeNull();
    });

    it('returns null when native returns a malformed object', async () => {
      RN.__mockStore.set(TRACK_ID, { positionSec: 'not-a-number' });
      expect(await getLastKnownPosition(TRACK_ID)).toBeNull();
    });

    it('clearLastKnownPosition(null) clears the whole cache', async () => {
      RN.__mockStore.set(TRACK_ID, {
        positionSec: 1,
        durationSec: 2,
        updatedAt: 3,
      });
      await clearLastKnownPosition(null);
      expect(RN.__mockStore.size).toBe(0);
    });
  });

  describe('retry on POST failure', () => {
    it('does not throw out of the scheduler when fetch rejects', async () => {
      (global as any).fetch = jest.fn(async () => {
        throw new Error('network down');
      });
      await configureProgressSync({
        endpoint: 'https://example.com/progress',
        intervalMs: 1_000,
      });
      RN.__mockEmit(Event.PlaybackActiveTrackChanged, {
        lastPosition: 0,
        track: ACTIVE_TRACK,
      });
      RN.__mockEmit(Event.PlaybackProgressUpdated, {
        position: 1,
        duration: 100,
        buffered: 5,
      });
      // Should not bubble the rejection.
      await expect(flushProgressSync()).resolves.toBeUndefined();
      expect((global as any).fetch).toHaveBeenCalledTimes(1);
    });
  });
});
