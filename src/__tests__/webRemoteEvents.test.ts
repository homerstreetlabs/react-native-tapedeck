/* eslint-disable @typescript-eslint/no-explicit-any */
// The public API on web, with the web module behind it and shaka-player, the
// <audio> element and the Media Session API replaced by fakes.

type Listener = (...args: unknown[]) => unknown;
const mockListeners = new Map<string, Set<Listener>>();

jest.mock('react-native', () => ({
  AppRegistry: { registerHeadlessTask: jest.fn() },
  Platform: { OS: 'web' },
  DeviceEventEmitter: {
    addListener(event: string, listener: Listener) {
      if (!mockListeners.has(event)) mockListeners.set(event, new Set());
      mockListeners.get(event)!.add(listener);
      return { remove: () => mockListeners.get(event)?.delete(listener) };
    },
    emit(event: string, ...args: unknown[]) {
      mockListeners.get(event)?.forEach((listener) => listener(...args));
    },
  },
}));

jest.mock('shaka-player/dist/shaka-player.ui', () => {
  class Player {
    static isBrowserSupported = () => true;
    attach = jest.fn();
    addEventListener = jest.fn();
    load = jest.fn(async () => undefined);
    unload = jest.fn(async () => undefined);
  }
  return {
    __esModule: true,
    default: { polyfill: { installAll: jest.fn() }, Player },
  };
});

jest.mock('../NativeTrackPlayer', () => {
  const { TrackPlayerModule } = jest.requireActual(
    '../../web/TrackPlayerModule'
  );
  return { __esModule: true, default: new TrackPlayerModule(), Constants: {} };
});

jest.mock('../resolveAssetSource', () => ({
  __esModule: true,
  default: () => null,
}));

import { Event } from '../constants/Event';
import * as TrackPlayer from '../trackPlayer';

const element: any = {
  currentTime: 0,
  seekable: { length: 0, end: () => 0 },
  setAttribute: jest.fn(),
  addEventListener: jest.fn(),
  play: jest.fn(async () => undefined),
  pause: jest.fn(),
};
const setActionHandler = jest.fn();
(globalThis as any).document = { createElement: () => element };
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { mediaSession: { setActionHandler } },
});

function mediaAction(action: string) {
  const handler = setActionHandler.mock.calls.find(
    ([name]) => name === action
  )?.[1];
  return handler({ action });
}

describe('web media controls through the public API', () => {
  it('go to a RemotePause listener while it is registered, and pause the player once it is removed', async () => {
    await TrackPlayer.setupPlayer();
    await TrackPlayer.add([{ url: 'a' }]);
    await TrackPlayer.play();

    const onRemotePause = jest.fn();
    const subscription = TrackPlayer.addEventListener(
      Event.RemotePause,
      onRemotePause
    );
    await mediaAction('pause');
    expect(onRemotePause).toHaveBeenCalledTimes(1);
    expect(element.pause).not.toHaveBeenCalled();
    expect(TrackPlayer.getPlayWhenReady()).toBe(true);

    subscription.remove();
    await mediaAction('pause');
    expect(onRemotePause).toHaveBeenCalledTimes(1);
    expect(element.pause).toHaveBeenCalledTimes(1);
    expect(TrackPlayer.getPlayWhenReady()).toBe(false);
  });
});

describe('web features the browser does not offer', () => {
  it('getAudioRoute() returns no outputs instead of throwing', async () => {
    expect(TrackPlayer.getAudioRoute()).toEqual([]);
    await expect(TrackPlayer.getAudioRouteAsync()).resolves.toEqual({
      inputs: [],
      outputs: [],
    });
  });

  it('the audio cache stays empty and prefetch() rejects', async () => {
    await TrackPlayer.configureAudioCache({
      maxBytes: 1_000_000,
      cacheKeyTransform: (url) => url.split('?')[0]!,
    });
    await expect(
      TrackPlayer.prefetch('https://example.com/a.mp3?token=1')
    ).rejects.toMatchObject({ code: 'prefetch_failed' });
    await TrackPlayer.evictFromCache('https://example.com/a.mp3');
    await TrackPlayer.clearCache();
    await expect(TrackPlayer.getCacheStats()).resolves.toEqual({
      bytesUsed: 0,
      itemCount: 0,
      hits: 0,
      misses: 0,
    });
    await TrackPlayer.configureAudioCache(null);
  });
});
