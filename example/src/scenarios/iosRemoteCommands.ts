import {
  NativeModules,
  TurboModuleRegistry,
  type TurboModule,
} from 'react-native';
import TrackPlayer, {
  Capability,
  Event,
  State,
} from '@anojht/react-native-audio-player';

import type { Scenario, ScenarioContext } from './types';

// Remote commands go through the system with the example app's debug-only
// `RemoteCommandProbe`, as the lock screen, a headset or a car sends them.
// The scenario harness listens to every event, so every `remote-*` event has
// a JS listener. To act as an app without one, a scenario sends the native
// module a smaller set of handled events directly.
interface RemoteCommandProbe {
  sendCommand(command: number): Promise<boolean>;
}

const probe = () =>
  NativeModules.RemoteCommandProbe as RemoteCommandProbe | undefined;

// MediaRemote command numbers.
const Command = {
  play: 0,
  pause: 1,
  togglePlayPause: 2,
  stop: 3,
  next: 4,
  previous: 5,
  skipForward: 17,
  skipBackward: 18,
} as const;

const native = () =>
  TurboModuleRegistry.get<
    TurboModule & { setHandledRemoteEvents?(eventNames: string[]): void }
  >('TrackPlayer');

const REMOTE_EVENTS = Object.values(Event).filter((event) =>
  event.startsWith('remote-')
);

function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}`;
}

const FORWARD_S = 10;
const BACKWARD_S = 5;

const iosOnly =
  (scenario: Scenario): Scenario =>
  async (t) => {
    if (t.platform !== 'ios') {
      t.log('iOS only');
      return;
    }
    t.check('RemoteCommandProbe is linked', probe() !== undefined);
    if (probe()) await scenario(t);
  };

async function setHandled(t: ScenarioContext, eventNames: string[]) {
  const module = native();
  if (typeof module?.setHandledRemoteEvents !== 'function') {
    throw new Error('setHandledRemoteEvents is not implemented');
  }
  await t.step(`handled events: ${eventNames.join(', ') || 'none'}`, () =>
    module.setHandledRemoteEvents!(eventNames)
  );
}

async function setupQueue(
  t: ScenarioContext,
  options: { skipMode?: boolean } = {}
) {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('reset', () => TrackPlayer.reset());
  await t.step('updateOptions', () =>
    TrackPlayer.updateOptions({
      capabilities: [
        Capability.Play,
        Capability.Pause,
        Capability.Stop,
        Capability.SkipToNext,
        Capability.SkipToPrevious,
        Capability.JumpForward,
        Capability.JumpBackward,
        Capability.SeekTo,
      ],
      forwardJumpInterval: FORWARD_S,
      backwardJumpInterval: BACKWARD_S,
      iosNextPreviousCommandsSkip: options.skipMode ?? false,
    })
  );
  await t.step('add three tracks', () =>
    TrackPlayer.add([
      { url: mediaUrl(t, '/vod.m4a'), title: 'Remote one' },
      { url: mediaUrl(t, '/long.mp3'), title: 'Remote two' },
      { url: mediaUrl(t, '/short.m4a'), title: 'Remote three' },
    ])
  );
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    20_000
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('playing before the first command', (await playing) !== undefined);
  await t.step('seekTo(30)', () => TrackPlayer.seekTo(30));
  await t.wait(500);
}

/** Sends `command` and returns the `remote-*` events JS received for it. */
async function press(
  t: ScenarioContext,
  name: keyof typeof Command,
  settleMs = 1_500
) {
  const mark = t.events().length;
  const sent = await t.step(`send ${name}`, () =>
    probe()!.sendCommand(Command[name])
  );
  t.check(`${name} was delivered`, Boolean(sent), sent);
  await t.wait(settleMs);
  return t
    .events()
    .slice(mark)
    .map((recorded) => recorded.event)
    .filter((event) => event.startsWith('remote-'));
}

const position = () => TrackPlayer.getProgress().position;

const near = (actual: number, expected: number) =>
  Math.abs(actual - expected) < 1.5;

async function pausedAt(t: ScenarioContext, seconds: number) {
  await t.step('pause', () => TrackPlayer.pause());
  await t.step(`seekTo(${seconds})`, () => TrackPlayer.seekTo(seconds));
  await t.wait(500);
}

// No JS listener for any remote event: each command is carried out by the
// player itself, and nothing is emitted.
const withoutListeners: Scenario = async (t) => {
  await setupQueue(t);
  await setHandled(t, []);

  let emitted = await press(t, 'pause');
  t.check('pause: nothing emitted', emitted.length === 0, emitted);
  t.check('pause: playWhenReady false', !TrackPlayer.getPlayWhenReady());

  emitted = await press(t, 'play');
  t.check('play: nothing emitted', emitted.length === 0, emitted);
  t.check('play: playWhenReady true', TrackPlayer.getPlayWhenReady());
  t.check('play: playing', TrackPlayer.isPlaying());

  emitted = await press(t, 'togglePlayPause');
  t.check('toggle: nothing emitted', emitted.length === 0, emitted);
  t.check('toggle pauses', !TrackPlayer.getPlayWhenReady());
  emitted = await press(t, 'togglePlayPause');
  t.check('toggle plays', TrackPlayer.getPlayWhenReady(), emitted);

  await pausedAt(t, 40);
  emitted = await press(t, 'skipForward');
  t.check('skipForward: nothing emitted', emitted.length === 0, emitted);
  const forward = position();
  t.check(`skipForward moves ${FORWARD_S} s`, near(forward, 40 + FORWARD_S), {
    position: forward,
  });
  emitted = await press(t, 'skipBackward');
  t.check('skipBackward: nothing emitted', emitted.length === 0, emitted);
  const backward = position();
  t.check(
    `skipBackward moves ${BACKWARD_S} s`,
    near(backward, 40 + FORWARD_S - BACKWARD_S),
    { position: backward }
  );

  emitted = await press(t, 'next');
  t.check('next: nothing emitted', emitted.length === 0, emitted);
  t.check(
    'next moves to index 1',
    TrackPlayer.getActiveTrackIndex() === 1,
    TrackPlayer.getActiveTrackIndex()
  );
  emitted = await press(t, 'previous');
  t.check('previous: nothing emitted', emitted.length === 0, emitted);
  t.check(
    'previous moves to index 0',
    TrackPlayer.getActiveTrackIndex() === 0,
    TrackPlayer.getActiveTrackIndex()
  );

  emitted = await press(t, 'stop');
  t.check('stop: nothing emitted', emitted.length === 0, emitted);
  const { state } = await t.step('getPlaybackState', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('stop stops', state === State.Stopped, state);

  await setHandled(t, REMOTE_EVENTS);
  await t.step('reset', () => TrackPlayer.reset());
};

// Every remote event has a JS listener: each command is emitted once and the
// example's playback service carries it out.
const withListeners: Scenario = async (t) => {
  await setupQueue(t);
  if (typeof native()?.setHandledRemoteEvents === 'function') {
    await setHandled(t, REMOTE_EVENTS);
  }

  let emitted = await press(t, 'pause');
  t.check(
    'pause emits RemotePause once',
    emitted.join() === Event.RemotePause,
    emitted
  );
  emitted = await press(t, 'play');
  t.check(
    'play emits RemotePlay once',
    emitted.join() === Event.RemotePlay,
    emitted
  );

  await pausedAt(t, 40);
  emitted = await press(t, 'skipForward');
  t.check(
    'skipForward emits RemoteJumpForward once',
    emitted.join() === Event.RemoteJumpForward,
    emitted
  );
  const forward = position();
  t.check(
    `skipForward moves ${FORWARD_S} s once`,
    near(forward, 40 + FORWARD_S),
    { position: forward }
  );

  emitted = await press(t, 'next');
  t.check(
    'next emits RemoteNext once',
    emitted.join() === Event.RemoteNext,
    emitted
  );
  t.check(
    'next moves to index 1',
    TrackPlayer.getActiveTrackIndex() === 1,
    TrackPlayer.getActiveTrackIndex()
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// The headset toggle pauses only while playback is requested and under way.
// Stopped, ended, or loaded and never played, it plays.
const toggleFromEveryState: Scenario = async (t) => {
  await setupQueue(t);

  let emitted = await press(t, 'togglePlayPause');
  t.check(
    'toggle while playing emits RemotePause',
    emitted.join() === Event.RemotePause,
    emitted
  );
  emitted = await press(t, 'togglePlayPause');
  t.check(
    'toggle while paused emits RemotePlay',
    emitted.join() === Event.RemotePlay,
    emitted
  );

  await t.step('stop', () => TrackPlayer.stop());
  await t.wait(500);
  emitted = await press(t, 'togglePlayPause', 3_000);
  t.check(
    'toggle while stopped emits RemotePlay',
    emitted.join() === Event.RemotePlay,
    emitted
  );
  t.check('toggle while stopped plays', TrackPlayer.isPlaying());

  await t.step('reset', () => TrackPlayer.reset());
  await t.step('add a 5 s track', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/short.m4a'), title: 'Ends' })
  );
  const ended = t.waitForEvent(Event.PlaybackQueueEnded, undefined, 20_000);
  await t.step('play', () => TrackPlayer.play());
  t.check('queue ends', (await ended) !== undefined);
  emitted = await press(t, 'togglePlayPause', 3_000);
  t.check(
    'toggle after the queue ended emits RemotePlay',
    emitted.join() === Event.RemotePlay,
    emitted
  );
  t.check('toggle after the queue ended plays', TrackPlayer.isPlaying());

  await t.step('reset', () => TrackPlayer.reset());
  await t.step('add without playing', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/vod.m4a'), title: 'Ready' })
  );
  await t.wait(2_000);
  emitted = await press(t, 'togglePlayPause', 3_000);
  t.check(
    'toggle on a loaded, unplayed track emits RemotePlay',
    emitted.join() === Event.RemotePlay,
    emitted
  );
  t.check('toggle on a loaded, unplayed track plays', TrackPlayer.isPlaying());
  await t.step('reset', () => TrackPlayer.reset());
};

// With `iosNextPreviousCommandsSkip`, next and previous jump once by the
// configured intervals: emitted when JS listens, done natively otherwise.
const skipModeJumpsOnce: Scenario = async (t) => {
  await setupQueue(t, { skipMode: true });

  await pausedAt(t, 40);
  let emitted = await press(t, 'next');
  t.check(
    'next emits RemoteJumpForward once',
    emitted.join() === Event.RemoteJumpForward,
    emitted
  );
  let now = position();
  t.check(`next jumps ${FORWARD_S} s, not twice that`, near(now, 50), {
    position: now,
  });
  emitted = await press(t, 'previous');
  t.check(
    'previous emits RemoteJumpBackward once',
    emitted.join() === Event.RemoteJumpBackward,
    emitted
  );
  now = position();
  t.check(`previous jumps back ${BACKWARD_S} s`, near(now, 45), {
    position: now,
  });

  if (typeof native()?.setHandledRemoteEvents !== 'function') {
    t.log('setHandledRemoteEvents is not implemented; skipping the rest');
    return;
  }
  await setHandled(
    t,
    REMOTE_EVENTS.filter(
      (event) =>
        event !== Event.RemoteJumpForward && event !== Event.RemoteJumpBackward
    )
  );
  await pausedAt(t, 40);
  emitted = await press(t, 'next');
  t.check('without a jump listener next emits nothing', !emitted.length, {
    emitted,
  });
  now = position();
  t.check(`without a jump listener next jumps ${FORWARD_S} s`, near(now, 50), {
    position: now,
  });
  t.check(
    'next stays on the track',
    TrackPlayer.getActiveTrackIndex() === 0,
    TrackPlayer.getActiveTrackIndex()
  );
  await setHandled(t, REMOTE_EVENTS);
  await t.step('reset', () => TrackPlayer.reset());
};

export const scenarios: Record<string, Scenario> = {
  'ios-remote-without-listeners': iosOnly(withoutListeners),
  'ios-remote-with-listeners': iosOnly(withListeners),
  'ios-remote-toggle-from-every-state': iosOnly(toggleFromEveryState),
  'ios-remote-skip-mode-jumps-once': iosOnly(skipModeJumpsOnce),
};
