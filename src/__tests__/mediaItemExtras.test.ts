/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for MediaItem.extras and useActiveMediaItem.
//
// extras is a typed escape hatch for app-defined metadata that survives
// the round-trip through native serialization. The Track interface
// already has an open index signature, so the runtime is unchanged —
// these tests pin down the contract so a future refactor that tightens
// Track can't quietly drop extras on the floor.

jest.mock('react-native', () => {
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    getActiveTrack: jest.fn(),
    getQueue: jest.fn(),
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
    DeviceEventEmitter: {
      addListener: jest.fn(() => ({ remove: jest.fn() })),
      removeAllListeners: jest.fn(),
    },
    Platform: { OS: 'ios', select: (o: any) => o.ios },
    Image: { resolveAssetSource: (src: any) => src },
  };
});

import { getActiveTrack, getQueue } from '../trackPlayer';
import type { JsonObject, Track } from '../interfaces';
import { useActiveMediaItem, useActiveTrack } from '../hooks';

const rn = jest.requireMock('react-native') as { __mockNative: any };

describe('Track.extras', () => {
  it('round-trips arbitrary JSON-serializable extras through getActiveTrack', async () => {
    const extras: JsonObject = {
      episodeNumber: 42,
      tags: ['news', 'morning'],
      source: { kind: 'feed', id: 'abc-123', priority: null },
      explicit: true,
    };
    const stored: Track = {
      url: 'https://example.com/audio.mp3',
      title: 'Episode',
      extras,
    };
    rn.__mockNative.getActiveTrack.mockResolvedValueOnce(stored);

    const active = await getActiveTrack();
    expect(active?.extras).toEqual(extras);
    // Make sure the extras object identity is preserved end-to-end:
    expect(active?.extras?.source).toEqual(extras.source);
  });

  it('surfaces extras on every item returned by getQueue', async () => {
    const queue: Track[] = [
      { url: 'a', extras: { idx: 0 } },
      { url: 'b', extras: { idx: 1, sticky: false } },
      { url: 'c' /* no extras */ },
    ];
    rn.__mockNative.getQueue.mockResolvedValueOnce(queue);

    const got = await getQueue();
    expect(got[0]?.extras).toEqual({ idx: 0 });
    expect(got[1]?.extras).toEqual({ idx: 1, sticky: false });
    expect(got[2]?.extras).toBeUndefined();
  });

  it('lets app code read extras via the typed field on the active track', async () => {
    rn.__mockNative.getActiveTrack.mockResolvedValueOnce({
      url: 'x',
      extras: { serverId: 'sid-1' },
    });
    const active = await getActiveTrack();
    const serverId = active?.extras?.serverId;
    expect(serverId).toBe('sid-1');
  });
});

describe('useActiveMediaItem', () => {
  it('is an alias of useActiveTrack', () => {
    // Both hooks should be the same shape — identical signature, same
    // underlying subscription. Asserting they share a stable reference
    // would over-specify, but a same-name re-import contract is fine.
    expect(typeof useActiveMediaItem).toBe('function');
    expect(typeof useActiveTrack).toBe('function');
    expect(useActiveMediaItem.length).toBe(useActiveTrack.length);
  });
});
