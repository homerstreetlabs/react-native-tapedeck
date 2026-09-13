/* eslint-disable @typescript-eslint/no-explicit-any */
// A repeat `setupPlayer()` resolves with a development warning instead of
// rejecting, and native setup runs once.

jest.mock('react-native', () => {
  let initialized = false;
  const native = {
    // Models the native guard, which rejects a second setup.
    setupPlayer: jest.fn(async () => {
      if (initialized) {
        throw { code: 'player_already_initialized' };
      }
      initialized = true;
    }),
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
    DeviceEventEmitter: {
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

import type * as TrackPlayerApi from '../trackPlayer';

function loadTrackPlayer() {
  let api!: typeof TrackPlayerApi;
  let native!: { setupPlayer: jest.Mock };
  jest.isolateModules(() => {
    api = require('../trackPlayer');
    native = require('react-native').__mockNative;
  });
  return { api, native };
}

describe('setupPlayer() called more than once', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('resolves a repeat call with a warning and keeps the first setup', async () => {
    const { api, native } = loadTrackPlayer();
    await api.setupPlayer({ liveResumeBehavior: 'live-edge' });

    await expect(
      api.setupPlayer({ liveResumeBehavior: 'position' })
    ).resolves.toBeUndefined();
    expect(native.setupPlayer).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('shares one native setup between concurrent calls', async () => {
    const { api, native } = loadTrackPlayer();

    await expect(
      Promise.all([api.setupPlayer(), api.setupPlayer()])
    ).resolves.toEqual([undefined, undefined]);
    expect(native.setupPlayer).toHaveBeenCalledTimes(1);
  });

  it('runs native setup again after a failed call', async () => {
    const { api, native } = loadTrackPlayer();
    native.setupPlayer.mockRejectedValueOnce(new Error('not_supported'));

    await expect(api.setupPlayer()).rejects.toThrow('not_supported');
    await expect(api.setupPlayer()).resolves.toBeUndefined();
    expect(native.setupPlayer).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalled();
  });
});
