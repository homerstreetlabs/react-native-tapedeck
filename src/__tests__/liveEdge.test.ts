/* eslint-disable @typescript-eslint/no-explicit-any */
// Pin the JS surface + native branches for live-edge resume.
//
// The behaviour itself lives in native (iOS `LiveEdge.snap`, Android
// `BaseAudioPlayer.seekToLiveEdge`) and in the web player. These tests
// guard the JS surface against silent regressions and source-pin the
// three branches that make the feature correct:
//
//   1. `play()` snaps only when `liveResumeBehavior: 'live-edge'`.
//   2. The snap is gated on the item actually being live.
//   3. Defaults stay 'position', so existing apps are unaffected.
//
// (2) is load-bearing rather than cosmetic: for an on-demand track the
// seekable range spans the whole asset, so an ungated "seek to the end
// of seekable" would jump to the END of the track.

jest.mock('react-native', () => {
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    updateOptions: jest.fn(async () => undefined),
    seekToLiveEdge: jest.fn(async () => undefined),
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
    })),
    DeviceEventEmitter: {
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

import * as fs from 'fs';
import * as path from 'path';

import type { PlayerOptions, LiveResumeBehavior } from '../interfaces';
import { seekToLiveEdge, setupPlayer } from '../trackPlayer';

const RN = jest.requireMock('react-native') as {
  __mockNative: { setupPlayer: jest.Mock; seekToLiveEdge: jest.Mock };
};

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

describe('PlayerOptions.liveResumeBehavior', () => {
  beforeEach(() => {
    RN.__mockNative.setupPlayer.mockClear();
    RN.__mockNative.seekToLiveEdge.mockClear();
  });

  it('typechecks as an optional union', () => {
    const a: PlayerOptions = { liveResumeBehavior: 'live-edge' };
    const b: PlayerOptions = { liveResumeBehavior: 'position' };
    const c: PlayerOptions = {}; // omitted is fine
    const named: LiveResumeBehavior = 'live-edge';
    expect(a.liveResumeBehavior).toBe('live-edge');
    expect(b.liveResumeBehavior).toBe('position');
    expect(c.liveResumeBehavior).toBeUndefined();
    expect(named).toBe('live-edge');
  });

  it('threads through setupPlayer to the native module', async () => {
    await setupPlayer({ liveResumeBehavior: 'live-edge' });
    expect(RN.__mockNative.setupPlayer).toHaveBeenCalledTimes(1);
    const arg = RN.__mockNative.setupPlayer.mock.calls[0][0];
    expect(arg.liveResumeBehavior).toBe('live-edge');
  });

  it('does not invent the option when caller omits it', async () => {
    // setupPlayer() runs native setup once per module, so load a fresh one.
    let freshSetupPlayer!: typeof setupPlayer;
    let native!: { setupPlayer: jest.Mock };
    jest.isolateModules(() => {
      freshSetupPlayer = require('../trackPlayer').setupPlayer;
      native = require('react-native').__mockNative;
    });
    await freshSetupPlayer({});
    const arg = native.setupPlayer.mock.calls[0][0];
    // Must not default to 'live-edge' — that would silently change
    // resume behaviour for every existing app playing live audio.
    expect(arg.liveResumeBehavior).toBeUndefined();
  });
});

describe('seekToLiveEdge()', () => {
  beforeEach(() => {
    RN.__mockNative.seekToLiveEdge.mockClear();
  });

  it('delegates to the native module', async () => {
    await seekToLiveEdge();
    expect(RN.__mockNative.seekToLiveEdge).toHaveBeenCalledTimes(1);
  });
});

describe('native branches (source-level pins)', () => {
  it('iOS play() snaps only when resumeLiveAtEdge is set', () => {
    const swift = repoFile('ios', 'TrackPlayer.swift');
    const play = swift.match(
      /public func play\(resolve:[\s\S]*?resolve\(NSNull\(\)\)\s*\}/m
    );
    expect(play).not.toBeNull();
    expect(play![0]).toMatch(/resumeLiveAtEdge/);
    expect(play![0]).toMatch(/snapToLiveEdgeIfLive\(\)/);
  });

  it('iOS gates the snap on the active track being live', () => {
    const swift = repoFile('ios', 'TrackPlayer.swift');
    const snap = swift.match(
      /private func snapToLiveEdgeIfLive\(\)\s*\{[\s\S]*?\n {4}\}/m
    );
    expect(snap).not.toBeNull();
    expect(snap![0]).toMatch(/activeTrackIsLive/);
  });

  it('Android seekToLiveEdge requires the isLiveStream flag and a live window', () => {
    const kt = repoFile(
      'android/src/main/java/com/homerstreetlabs/kotlinaudio/players/BaseAudioPlayer.kt'
    );
    const fn = kt.match(/open fun seekToLiveEdge\(\)[\s\S]*?\n {4}\}/m);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/isLiveStream/);
    expect(fn![0]).toMatch(/isCurrentMediaItemLive/);
    expect(fn![0]).toMatch(/seekToDefaultPosition\(\)/);
  });

  it('Android play() branches on resumeLiveAtEdge', () => {
    const kt = repoFile(
      'android/src/main/java/com/homerstreetlabs/tapedeck/service/MusicService.kt'
    );
    const fn = kt.match(/fun play\(\)\s*\{[\s\S]*?\n {4}\}/m);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/resumeLiveAtEdge/);
    expect(fn![0]).toMatch(/seekToLiveEdge\(\)/);
  });

  it('web seekToLiveEdge is gated on isLiveStream', () => {
    // Without this guard, an on-demand track would seek to the end of
    // `seekable` — i.e. jump to the end of the track.
    const ts = repoFile('web/TrackPlayer/Player.ts');
    const fn = ts.match(/public seekToLiveEdge\(\)\s*\{[\s\S]*?\n {2}\}/m);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/isLiveStream/);
  });
});
