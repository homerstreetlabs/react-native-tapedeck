import TrackPlayer, { Event, State } from '@anojht/react-native-audio-player';

// @ts-expect-error – sure we can import this
import pure from '../assets/resources/pure.m4a';
import type { Scenario } from './types';

const harnessSmoke: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add pure.m4a', () =>
    TrackPlayer.add({ url: pure, title: 'Pure', artist: 'Scenario harness' })
  );

  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    15_000
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('playing event within 15 s', (await playing) !== undefined);
  const afterPlay = await t.step('getPlaybackState', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('state is playing', afterPlay.state === State.Playing, afterPlay);

  const paused = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Paused
  );
  await t.step('pause', () => TrackPlayer.pause());
  t.check('paused event', (await paused) !== undefined);
  const afterPause = await t.step('getPlaybackState', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('state is paused', afterPause.state === State.Paused, afterPause);

  await t.step('reset', () => TrackPlayer.reset());
};

const harnessCheckFails: Scenario = async (t) => {
  t.check('deliberately failing check', false);
};

const harnessStepThrows: Scenario = async (t) => {
  await t.step('deliberately throwing step', () => {
    throw new Error('deliberate step failure');
  });
};

export const scenarios: Record<string, Scenario> = {
  'harness-smoke': harnessSmoke,
  'harness-check-fails': harnessCheckFails,
  'harness-step-throws': harnessStepThrows,
};
