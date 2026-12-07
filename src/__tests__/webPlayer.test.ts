/* eslint-disable @typescript-eslint/no-explicit-any */
// Web player behavior, with shaka-player, the <audio> element, and the
// Media Session API replaced by fakes.

jest.mock('react-native', () => ({
  DeviceEventEmitter: { emit: jest.fn() },
}));

jest.mock('shaka-player/dist/shaka-player.ui', () => {
  const players: any[] = [];
  class Player {
    static isBrowserSupported = () => true;
    element: any;
    attach = jest.fn((element: any) => {
      this.element = element;
    });
    addEventListener = jest.fn();
    // Loading a source resets the element's playback position.
    load = jest.fn(async () => {
      this.element.currentTime = 0;
    });
    unload = jest.fn(async () => undefined);
    constructor() {
      players.push(this);
    }
  }
  return {
    __esModule: true,
    __players: players,
    default: { polyfill: { installAll: jest.fn() }, Player },
  };
});

import { DeviceEventEmitter } from 'react-native';

import { TrackPlayerModule } from '../../web/TrackPlayerModule';
import { RepeatMode } from '../../web/TrackPlayer';
import { SetupNotCalledError } from '../../web/TrackPlayer/SetupNotCalledError';
import { Event } from '../constants/Event';
import { State } from '../constants/State';
import type { PlayerOptions } from '../interfaces';

const shaka = jest.requireMock('shaka-player/dist/shaka-player.ui') as {
  __players: any[];
};
const emit = DeviceEventEmitter.emit as jest.Mock;
const lastShakaPlayer = () => shaka.__players[shaka.__players.length - 1];

let element: any;
let setActionHandler: jest.Mock;

beforeEach(() => {
  shaka.__players.length = 0;
  emit.mockClear();
  element = {
    currentTime: 0,
    seekable: { length: 0, end: () => 0 },
    setAttribute: jest.fn(),
    addEventListener: jest.fn(),
    play: jest.fn(async () => undefined),
    pause: jest.fn(),
  };
  (globalThis as any).document = { createElement: () => element };
  setActionHandler = jest.fn();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaSession: { setActionHandler } },
  });
});

async function setup(options?: PlayerOptions) {
  const player = new TrackPlayerModule();
  await player.setupPlayer(options);
  return player;
}

function goLive(currentTime: number, edge: number) {
  element.seekable = { length: 1, end: () => edge };
  element.currentTime = currentTime;
}

async function playingSecondTrack(urls: string[]) {
  const player = await setup();
  await player.add(urls.map((url) => ({ url })));
  await player.skip(1);
  await player.play();
  lastShakaPlayer().load.mockClear();
  element.play.mockClear();
  emit.mockClear();
  return player;
}

async function stoppedOnSecondTrack(urls: string[]) {
  const player = await playingSecondTrack(urls);
  await player.stop();
  emit.mockClear();
  return player;
}

function activeTrackChanges() {
  return emit.mock.calls
    .filter(([event]) => event === Event.PlaybackActiveTrackChanged)
    .map(([, payload]) => ({
      lastIndex: payload.lastIndex,
      lastTrack: payload.lastTrack?.url,
      index: payload.index,
      track: payload.track?.url,
    }));
}

function activeTrackReasons() {
  return emit.mock.calls
    .filter(([event]) => event === Event.PlaybackActiveTrackChanged)
    .map(([, payload]) => payload.reason);
}

function stoppedStateEmits() {
  return emit.mock.calls.filter(
    ([event, payload]) =>
      event === Event.PlaybackState && payload.state === State.Stopped
  ).length;
}

async function endTrack() {
  const [, onEnded] = element.addEventListener.mock.calls.find(
    ([name]: [string]) => name === 'ended'
  );
  await onEnded();
}

describe('web setupPlayer()', () => {
  it('creates one shaka player for concurrent calls', async () => {
    const player = new TrackPlayerModule();
    await Promise.all([player.setupPlayer(), player.setupPlayer()]);
    expect(shaka.__players).toHaveLength(1);
  });

  it('resolves a repeat call and keeps the first options', async () => {
    const player = await setup({ liveResumeBehavior: 'live-edge' });
    await expect(
      player.setupPlayer({ liveResumeBehavior: 'position' })
    ).resolves.toBeUndefined();

    await player.add([{ url: 'live', isLiveStream: true }]);
    goLive(40, 100);
    await player.play();
    expect(element.currentTime).toBe(100);
  });

  it('runs setup again after a failed attempt', async () => {
    const player = new TrackPlayerModule();
    const createElement = (globalThis as any).document.createElement;
    (globalThis as any).document.createElement = () => {
      throw new Error('no audio element');
    };
    await expect(player.setupPlayer()).rejects.toThrow('no audio element');

    (globalThis as any).document.createElement = createElement;
    await expect(player.setupPlayer()).resolves.toBeUndefined();
    expect(shaka.__players).toHaveLength(1);
  });
});

describe('web play()', () => {
  it('throws before setupPlayer()', async () => {
    await expect(new TrackPlayerModule().play()).rejects.toThrow(
      SetupNotCalledError
    );
  });

  it('does nothing on an empty queue', async () => {
    const player = await setup();
    await player.play();
    expect(player.getPlayWhenReady()).toBe(false);

    await player.add([{ url: 'a' }]);
    expect(element.play).not.toHaveBeenCalled();
  });

  it('starts the first track after setQueue()', async () => {
    const player = await setup();
    await player.setQueue([{ url: 'a' }, { url: 'b' }]);
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['a']]);
    expect(element.play).toHaveBeenCalledTimes(1);
  });

  it('plays a track that is still loading without loading it again', async () => {
    const player = await setup();
    const adding = player.add([{ url: 'a' }]);
    await player.play();
    await adding;
    expect(lastShakaPlayer().load.mock.calls).toEqual([['a']]);
    expect(element.play).toHaveBeenCalled();
  });
});

describe('web setQueue()', () => {
  it('keeps playWhenReady, emits no stopped state, and makes track 0 active', async () => {
    const player = await setup();
    await player.add([{ url: 'a' }]);
    await player.play();
    emit.mockClear();

    await player.setQueue([{ url: 'b' }, { url: 'c' }]);
    expect(player.getPlayWhenReady()).toBe(true);
    expect(emit).not.toHaveBeenCalledWith(Event.PlaybackState, {
      state: State.Stopped,
    });
    expect(player.getActiveTrackIndex()).toBe(0);
  });

  it('with an empty queue leaves no active track', async () => {
    const player = await setup();
    await player.add([{ url: 'a' }]);
    await player.setQueue([]);
    expect(player.getActiveTrackIndex()).toBeNull();
    await player.play();
    expect(player.getPlayWhenReady()).toBe(false);
  });
});

describe('web add()', () => {
  it('keeps the playing track active when tracks are inserted before it', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.add([{ url: 'x' }], 0);
    expect(player.getActiveTrackIndex()).toBe(2);
    await expect(player.getActiveTrack()).resolves.toEqual({ url: 'b' });
    expect(activeTrackChanges()).toEqual([]);
  });

  it('restarts the stopped track after tracks are inserted before it', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.add([{ url: 'x' }], 0);
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['b']]);
  });

  it('repeats the playing track after tracks are inserted before it', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    player.setRepeatMode(RepeatMode.Track);
    await player.add([{ url: 'x' }], 0);
    await endTrack();
    expect(lastShakaPlayer().load).not.toHaveBeenCalled();
    expect(element.play).toHaveBeenCalled();
  });
});

describe('web load()', () => {
  it('replaces the active track', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await player.load({ url: 'z' });
    expect(player.getQueue()).toEqual([{ url: 'a' }, { url: 'z' }]);
    await expect(player.getActiveTrack()).resolves.toEqual({ url: 'z' });

    lastShakaPlayer().load.mockClear();
    await player.skip(1);
    expect(lastShakaPlayer().load).not.toHaveBeenCalled();
  });

  it('adds the track to an empty queue and makes it active', async () => {
    const player = await setup();
    await player.load({ url: 'z' });
    expect(player.getQueue()).toEqual([{ url: 'z' }]);
    expect(player.getActiveTrackIndex()).toBe(0);
  });
});

describe('web move()', () => {
  it('moves a track onto the stopped track and keeps the stopped track active', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.move(0, 1);
    expect(player.getQueue()).toEqual([
      { url: 'b' },
      { url: 'a' },
      { url: 'c' },
    ]);
    expect(player.getActiveTrackIndex()).toBe(0);
  });

  it('moves the playing track and keeps it active', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.move(1, 2);
    expect(player.getQueue()).toEqual([
      { url: 'a' },
      { url: 'c' },
      { url: 'b' },
    ]);
    expect(player.getActiveTrackIndex()).toBe(2);
    expect(lastShakaPlayer().load).not.toHaveBeenCalled();
  });
});

describe('web active track events', () => {
  it('report a skip to another track', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.skip(2);
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: 2, track: 'c' },
    ]);
  });

  it('report nothing when play() restarts the stopped track', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b']);
    await player.play();
    expect(activeTrackChanges()).toEqual([]);
  });

  it('report the next track when the stopped track is removed', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.remove([1]);
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: 1, track: 'c' },
    ]);
  });

  it('give seek as the reason for a skip', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.skip(2);
    await player.skipToPrevious();
    expect(activeTrackReasons()).toEqual(['seek', 'seek']);
  });

  it('give auto as the reason when a finished track moves on', async () => {
    await playingSecondTrack(['a', 'b', 'c']);
    await endTrack();
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: 2, track: 'c' },
    ]);
    expect(activeTrackReasons()).toEqual(['auto']);
  });

  it('report each repeat-one loop with the repeat reason', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    player.setRepeatMode(RepeatMode.Track);
    element.currentTime = 42;
    await endTrack();
    await endTrack();
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: 1, track: 'b' },
      { lastIndex: 1, lastTrack: 'b', index: 1, track: 'b' },
    ]);
    expect(activeTrackReasons()).toEqual(['repeat', 'repeat']);
    const [, payload] = emit.mock.calls.find(
      ([event]) => event === Event.PlaybackActiveTrackChanged
    );
    expect(payload.lastPosition).toBe(42);
  });

  it('report a one-track queue looping under repeat-queue as a repeat', async () => {
    const player = await setup();
    await player.add([{ url: 'a' }]);
    await player.play();
    player.setRepeatMode(RepeatMode.Playlist);
    emit.mockClear();
    await endTrack();
    expect(activeTrackReasons()).toEqual(['repeat']);
  });

  it('give auto as the reason when repeat-queue wraps to the first track', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    player.setRepeatMode(RepeatMode.Playlist);
    await endTrack();
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: 0, track: 'a' },
    ]);
    expect(activeTrackReasons()).toEqual(['auto']);
  });

  it('give playlistChanged as the reason for queue edits', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.remove([1]);
    await player.setQueue([{ url: 'x' }]);
    await player.load({ url: 'y' });
    await player.remove([0]);
    expect(activeTrackReasons()).toEqual([
      'playlistChanged',
      'playlistChanged',
      'playlistChanged',
      'playlistChanged',
    ]);
    expect(activeTrackChanges()[3]).toEqual({
      lastIndex: 0,
      lastTrack: 'y',
      index: undefined,
      track: undefined,
    });
  });

  it('give playlistChanged as the reason for the first add()', async () => {
    const player = await setup();
    await player.add([{ url: 'a' }]);
    expect(activeTrackReasons()).toEqual(['playlistChanged']);
  });

  it('report the new first track when setQueue() replaces the queue', async () => {
    const player = await setup();
    await player.add([{ url: 'a' }]);
    await player.play();
    emit.mockClear();

    await player.setQueue([{ url: 'b' }, { url: 'c' }]);
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 0, lastTrack: 'a', index: 0, track: 'b' },
    ]);
  });
});

describe('web stop()', () => {
  it('stops, and play() then restarts the stopped track with the queue kept', async () => {
    const player = await setup();
    await player.add([{ url: 'a' }, { url: 'b' }]);
    await player.skip(1);
    await player.play();
    emit.mockClear();

    await player.stop();
    expect(player.getPlayWhenReady()).toBe(false);
    expect(emit).toHaveBeenCalledWith(Event.PlaybackState, {
      state: State.Stopped,
    });

    const shakaPlayer = lastShakaPlayer();
    shakaPlayer.load.mockClear();
    element.play.mockClear();
    await player.play();
    expect(shakaPlayer.load.mock.calls).toEqual([['b']]);
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(player.getPlayWhenReady()).toBe(true);
    expect(player.getActiveTrackIndex()).toBe(1);
    expect(player.getQueue()).toHaveLength(2);
  });

  it('keeps the stopped track as the active track', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b']);
    expect(player.getActiveTrackIndex()).toBe(1);
    await expect(player.getActiveTrack()).resolves.toEqual({ url: 'b' });
  });

  it('restarts the stopped track after an earlier track is removed', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.remove([0]);
    expect(player.getActiveTrackIndex()).toBe(0);
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['b']]);
  });

  it('restarts the stopped track after a track moves across it', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.move(0, 2);
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['b']]);
  });

  it('moves to the next track without loading it when the stopped track is removed', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.remove([1]);
    expect(player.getActiveTrackIndex()).toBe(1);
    expect(lastShakaPlayer().load).not.toHaveBeenCalled();
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['c']]);
  });

  it('restarts at a position sought while stopped', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b']);
    await player.seekTo(30);
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['b']]);
    expect(element.currentTime).toBe(30);
  });

  it('restarts at 0 after a seek made before stop()', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await player.seekTo(30);
    await player.stop();
    await player.play();
    expect(element.currentTime).toBe(0);
  });

  it('drops a seek made while stopped when a second stop() follows', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b']);
    await player.seekTo(30);
    await player.stop();
    await player.play();
    expect(element.currentTime).toBe(0);
  });

  it('drops a seek made while stopped when the stopped track is removed', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b', 'c']);
    await player.seekTo(30);
    await player.remove([1]);
    await player.play();
    expect(lastShakaPlayer().load.mock.calls).toEqual([['c']]);
    expect(element.currentTime).toBe(0);
  });

  it('removes every track without a second stopped state', async () => {
    const player = await stoppedOnSecondTrack(['a', 'b']);
    await player.remove([0, 1]);
    expect(player.getActiveTrackIndex()).toBeNull();
    expect(stoppedStateEmits()).toBe(0);
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: undefined, track: undefined },
    ]);
  });
});

describe('web queue edits while playing', () => {
  it('keep the playing track active when an earlier track is removed', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.remove([0]);
    expect(player.getActiveTrackIndex()).toBe(0);
    expect(lastShakaPlayer().load).not.toHaveBeenCalled();
  });

  it('load the next track when the playing track is removed', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await player.remove([1]);
    expect(player.getActiveTrackIndex()).toBe(1);
    expect(lastShakaPlayer().load.mock.calls).toEqual([['c']]);
  });

  it('stop and clear the active track when every track is removed', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await player.remove([0, 1]);
    expect(player.getActiveTrackIndex()).toBeNull();
    expect(stoppedStateEmits()).toBe(1);
  });
});

describe('web reset()', () => {
  it('stops, clears playWhenReady, and empties the queue', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await player.reset();
    expect(player.getPlayWhenReady()).toBe(false);
    expect(emit).toHaveBeenCalledWith(Event.PlaybackState, {
      state: State.Stopped,
    });
    expect(player.getQueue()).toEqual([]);
    expect(player.getActiveTrackIndex()).toBeNull();
    expect(activeTrackChanges()).toEqual([
      { lastIndex: 1, lastTrack: 'b', index: undefined, track: undefined },
    ]);
    expect(activeTrackReasons()).toEqual(['playlistChanged']);
  });
});

describe('web browser media controls', () => {
  it('snap a paused live track to the live edge on play', async () => {
    const player = await setup({ liveResumeBehavior: 'live-edge' });
    await player.add([{ url: 'live', isLiveStream: true }]);
    await player.play();
    await player.pause();
    goLive(40, 100);
    element.play.mockClear();

    const onPlay = setActionHandler.mock.calls.find(
      ([action]) => action === 'play'
    )?.[1];
    expect(onPlay).toBeInstanceOf(Function);
    await onPlay();
    expect(element.currentTime).toBe(100);
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(player.getPlayWhenReady()).toBe(true);
  });
});

function mediaAction(action: string) {
  const handler = setActionHandler.mock.calls.find(
    ([name]) => name === action
  )?.[1];
  if (!handler) throw new Error(`no Media Session handler for ${action}`);
  return (details: object = {}) => handler({ action, ...details });
}

function emitted(event: Event) {
  return emit.mock.calls
    .filter(([name]) => name === event)
    .map(([, payload]) => payload);
}

function fireElementEvent(name: string) {
  for (const [event, listener] of element.addEventListener.mock.calls) {
    if (event === name) listener();
  }
}

describe('web pause from media controls', () => {
  it('clears playWhenReady and reports the change', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await mediaAction('pause')();
    expect(element.pause).toHaveBeenCalledTimes(1);
    expect(player.getPlayWhenReady()).toBe(false);
    expect(emitted(Event.PlaybackPlayWhenReadyChanged)).toEqual([
      { playWhenReady: false },
    ]);
  });

  it('keeps the next skip from starting playback', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await mediaAction('pause')();
    await player.skip(0);
    expect(element.play).not.toHaveBeenCalled();
  });

  it('is not confused with the pause the element makes at the end of a track', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    fireElementEvent('pause');
    await endTrack();
    expect(player.getPlayWhenReady()).toBe(true);
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(player.getActiveTrackIndex()).toBe(2);
  });
});

describe('web media controls without a JS listener', () => {
  it('play, pause and stop the player', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await mediaAction('pause')();
    element.play.mockClear();
    await mediaAction('play')();
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(player.getPlayWhenReady()).toBe(true);

    await mediaAction('stop')();
    expect(player.getPlayWhenReady()).toBe(false);
    expect(stoppedStateEmits()).toBe(1);
  });

  it('skip to the next and the previous track', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    await mediaAction('nexttrack')();
    expect(player.getActiveTrackIndex()).toBe(2);
    await mediaAction('previoustrack')();
    await mediaAction('previoustrack')();
    expect(player.getActiveTrackIndex()).toBe(0);
  });

  it('do nothing for next on the last track', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await expect(mediaAction('nexttrack')()).resolves.toBeUndefined();
    expect(player.getActiveTrackIndex()).toBe(1);
  });

  it('seek to a position', async () => {
    await playingSecondTrack(['a', 'b']);
    await mediaAction('seekto')({ seekTime: 42 });
    expect(element.currentTime).toBe(42);
  });

  it('jump by the offset the browser gives, else by the jump intervals', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    element.currentTime = 100;
    await mediaAction('seekforward')({ seekOffset: 5 });
    expect(element.currentTime).toBe(105);
    await mediaAction('seekforward')();
    expect(element.currentTime).toBe(120);
    await mediaAction('seekbackward')();
    expect(element.currentTime).toBe(105);

    await player.updateOptions({ backwardJumpInterval: 30 });
    await mediaAction('seekforward')();
    expect(element.currentTime).toBe(135);
    await player.updateOptions({ forwardJumpInterval: 10 });
    await mediaAction('seekforward')();
    await mediaAction('seekbackward')();
    expect(element.currentTime).toBe(115);
  });
});

describe('web media controls with a JS listener', () => {
  const handledEvents = [
    Event.RemotePlay,
    Event.RemotePause,
    Event.RemoteStop,
    Event.RemoteNext,
    Event.RemotePrevious,
    Event.RemoteSeek,
    Event.RemoteJumpForward,
    Event.RemoteJumpBackward,
  ];

  it('only emit the remote event', async () => {
    const player = await playingSecondTrack(['a', 'b', 'c']);
    player.setHandledRemoteEvents(handledEvents);
    element.currentTime = 50;

    await mediaAction('pause')();
    await mediaAction('stop')();
    await mediaAction('nexttrack')();
    await mediaAction('previoustrack')();
    await mediaAction('seekto')({ seekTime: 10 });
    await mediaAction('seekforward')();
    await mediaAction('seekbackward')({ seekOffset: 5 });
    await mediaAction('play')();

    expect(emit.mock.calls).toEqual([
      [Event.RemotePause, undefined],
      [Event.RemoteStop, undefined],
      [Event.RemoteNext, undefined],
      [Event.RemotePrevious, undefined],
      [Event.RemoteSeek, { position: 10 }],
      [Event.RemoteJumpForward, { interval: 15 }],
      [Event.RemoteJumpBackward, { interval: 5 }],
      [Event.RemotePlay, undefined],
    ]);
    expect(element.pause).not.toHaveBeenCalled();
    expect(element.play).not.toHaveBeenCalled();
    expect(element.currentTime).toBe(50);
    expect(player.getActiveTrackIndex()).toBe(1);
    expect(player.getPlayWhenReady()).toBe(true);
  });

  it('carry a command out again once its listener is gone', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    player.setHandledRemoteEvents([Event.RemotePause]);
    await mediaAction('pause')();
    expect(player.getPlayWhenReady()).toBe(true);

    player.setHandledRemoteEvents([]);
    await mediaAction('pause')();
    expect(player.getPlayWhenReady()).toBe(false);
  });
});

describe('web playback errors', () => {
  it('emit PlaybackError alongside the error state', async () => {
    await playingSecondTrack(['a', 'b']);
    const [, onError] = lastShakaPlayer().addEventListener.mock.calls.find(
      ([name]: [string]) => name === 'error'
    );
    onError({ detail: { code: 1002, message: 'HTTP error' } });
    expect(emitted(Event.PlaybackError)).toEqual([
      { code: '1002', message: 'HTTP error' },
    ]);
    expect(emitted(Event.PlaybackState)).toEqual([
      { state: State.Error, error: { code: '1002', message: 'HTTP error' } },
    ]);
  });
});

describe('web audio route and audio cache', () => {
  it('report no audio route', async () => {
    const player = await setup();
    expect(player.getAudioRoute()).toEqual([]);
    await expect(player.getAudioRouteAsync()).resolves.toEqual({
      inputs: [],
      outputs: [],
    });
  });

  it('report an empty cache and reject a prefetch', async () => {
    const player = await setup();
    await expect(
      player.configureAudioCache({ maxBytes: 1_000_000 })
    ).resolves.toBeUndefined();
    await expect(player.prefetch('a', 'a')).rejects.toMatchObject({
      code: 'prefetch_failed',
    });
    await expect(player.evictFromCache('a')).resolves.toBeUndefined();
    await expect(player.clearCache()).resolves.toBeUndefined();
    await expect(player.getCacheStats()).resolves.toEqual({
      bytesUsed: 0,
      itemCount: 0,
      hits: 0,
      misses: 0,
    });
  });
});

describe('web setPlayWhenReady()', () => {
  it('starts playback and snaps a live track when set to true, like play()', async () => {
    const player = await setup({ liveResumeBehavior: 'live-edge' });
    await player.add([{ url: 'live', isLiveStream: true }]);
    goLive(40, 100);

    await expect(player.setPlayWhenReady(true)).resolves.toBe(true);
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(element.currentTime).toBe(100);
  });

  it('pauses the element and clears the flag when set to false', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    expect(player.getPlayWhenReady()).toBe(true);
    expect(element.pause).not.toHaveBeenCalled();

    await expect(player.setPlayWhenReady(false)).resolves.toBe(false);
    expect(element.pause).toHaveBeenCalledTimes(1);
    expect(player.getPlayWhenReady()).toBe(false);
  });

  it('reports the change once when set to false', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await player.setPlayWhenReady(false);
    expect(
      emit.mock.calls.filter(
        ([event]) => event === Event.PlaybackPlayWhenReadyChanged
      )
    ).toEqual([[Event.PlaybackPlayWhenReadyChanged, { playWhenReady: false }]]);
  });

  it('pauses without unloading, so setting it back to true resumes', async () => {
    const player = await playingSecondTrack(['a', 'b']);
    await player.setPlayWhenReady(false);
    element.play.mockClear();

    await expect(player.setPlayWhenReady(true)).resolves.toBe(true);
    expect(lastShakaPlayer().load).not.toHaveBeenCalled();
    expect(lastShakaPlayer().unload).not.toHaveBeenCalled();
    expect(element.play).toHaveBeenCalledTimes(1);
    expect(player.getActiveTrackIndex()).toBe(1);
  });

  it('rejects before setupPlayer(), for either value', async () => {
    await expect(
      new TrackPlayerModule().setPlayWhenReady(true)
    ).rejects.toThrow(SetupNotCalledError);
    await expect(
      new TrackPlayerModule().setPlayWhenReady(false)
    ).rejects.toThrow(SetupNotCalledError);
  });
});
