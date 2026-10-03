import TrackPlayer, {
  Capability,
  Event,
  State,
} from '@anojht/react-native-audio-player';

import type { Scenario, ScenarioContext } from './types';

function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}`;
}

const clips = (t: ScenarioContext, titles: string[]) =>
  titles.map((title) => ({
    url: mediaUrl(t, `/vod.m4a?${title}`),
    title,
    artist: 'Scenario',
  }));

const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: { code?: string }) => `rejected: ${error?.code ?? String(error)}`
  );

const playingWithin = (t: ScenarioContext, timeoutMs = 20_000) =>
  t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    timeoutMs
  );

const androidOnly =
  (scenario: Scenario): Scenario =>
  async (t) => {
    if (t.platform !== 'android') {
      t.log('Android only');
      return;
    }
    await scenario(t);
  };

// Out-of-range and non-integer indexes reject with index_out_of_bounds, and
// the player keeps working afterwards.
const badIndexesReject: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add A B C', () => TrackPlayer.add(clips(t, ['A', 'B', 'C'])));
  const calls: [string, () => Promise<unknown>][] = [
    ['skip(-2)', () => TrackPlayer.skip(-2)],
    ['skip(999)', () => TrackPlayer.skip(999)],
    ['move(-1, 0)', () => TrackPlayer.move(-1, 0)],
    ['move(99, 0)', () => TrackPlayer.move(99, 0)],
    ['remove([1.5])', () => TrackPlayer.remove([1.5])],
  ];
  for (const [label, call] of calls) {
    const outcome = await t.step(label, () => settle(call()));
    t.check(
      `${label} rejects with index_out_of_bounds`,
      outcome === 'rejected: index_out_of_bounds',
      outcome
    );
  }
  const queue = await t.step('getQueue', () => TrackPlayer.getQueue());
  t.check('queue intact', queue.length === 3, queue.length);
  const playing = playingWithin(t);
  await t.step('play', () => TrackPlayer.play());
  t.check('still plays', (await playing) !== undefined);
  await t.step('reset', () => TrackPlayer.reset());
};

// reset() followed by unawaited calls must not wipe them.
const resetThenSetQueue: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add old queue', () => TrackPlayer.add(clips(t, ['Old'])));
  const playing = playingWithin(t);
  await t.step('reset; setQueue; play without awaiting', () => {
    TrackPlayer.reset();
    TrackPlayer.setQueue(clips(t, ['A', 'B']));
    TrackPlayer.play();
  });
  t.check('playback starts', (await playing) !== undefined);
  await t.wait(1_000);
  const queue = await t.step('getQueue', () => TrackPlayer.getQueue());
  t.check(
    'new queue survives',
    queue.map((track) => track.title).join() === 'A,B',
    queue.map((track) => track.title)
  );
  const state = await t.step('getPlaybackState', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('still playing', state.state === State.Playing, state);
  await t.step('reset', () => TrackPlayer.reset());
};

// Calls made while setupPlayer() is still binding the service wait for it.
const setupAddPlayUnawaited: Scenario = async (t) => {
  const playing = playingWithin(t);
  const outcomes = await t.step('setupPlayer; add; play without awaiting', () =>
    Promise.all([
      settle(TrackPlayer.setupPlayer()),
      settle(TrackPlayer.add(clips(t, ['A']))),
      settle(TrackPlayer.play()),
    ])
  );
  t.check(
    'every call resolves',
    outcomes.every((outcome) => outcome === 'resolved'),
    outcomes
  );
  t.check('playback starts', (await playing) !== undefined);
  await t.step('reset', () => TrackPlayer.reset());
};

// The host sends KEYCODE_MEDIA_FAST_FORWARD and KEYCODE_MEDIA_REWIND with
// `adb shell input keyevent` while this waits.
const mediaKeyJumps: Scenario = async (t) => {
  const interval = Number(t.params.interval ?? 7.5);
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step(`updateOptions jump interval ${interval}`, () =>
    TrackPlayer.updateOptions({
      capabilities: [
        Capability.Play,
        Capability.Pause,
        Capability.JumpForward,
        Capability.JumpBackward,
      ],
      forwardJumpInterval: interval,
      backwardJumpInterval: interval,
    })
  );
  await t.step('add A', () => TrackPlayer.add(clips(t, ['A'])));
  const playing = playingWithin(t);
  await t.step('play', () => TrackPlayer.play());
  t.check('playing', (await playing) !== undefined);
  const waitMs = Number(t.params.waitMs ?? 45_000);
  const forward = t.waitForEvent(Event.RemoteJumpForward, undefined, waitMs);
  const backward = t.waitForEvent(Event.RemoteJumpBackward, undefined, waitMs);
  console.log('[scenario] ready for media keys');
  const [forwardEvent, backwardEvent] = await Promise.all([forward, backward]);
  t.check(
    `RemoteJumpForward carries interval ${interval}`,
    forwardEvent?.interval === interval,
    forwardEvent
  );
  t.check(
    `RemoteJumpBackward carries interval ${interval}`,
    backwardEvent?.interval === interval,
    backwardEvent
  );
  await t.step('reset', () => TrackPlayer.reset());
};

const CAPABILITIES: Record<string, Capability> = {
  next: Capability.SkipToNext,
  previous: Capability.SkipToPrevious,
  jumpForward: Capability.JumpForward,
  jumpBackward: Capability.JumpBackward,
};

// Holds playback with the capabilities named in `params.first`, then
// switches to `params.then` through updateOptions, so the notification can
// be inspected for each.
const notificationCapabilities: Scenario = async (t) => {
  const pick = (names: unknown) =>
    String(names ?? '')
      .split(',')
      .filter((name) => name in CAPABILITIES)
      .map((name) => CAPABILITIES[name]!);
  const interval = Number(t.params.interval ?? 15);
  const options = (names: unknown) => ({
    capabilities: [Capability.Play, Capability.Pause, ...pick(names)],
    forwardJumpInterval: interval,
    backwardJumpInterval: interval,
  });
  const holdMs = Number(t.params.holdMs ?? 15_000);
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step(`updateOptions ${t.params.first}`, () =>
    TrackPlayer.updateOptions(options(t.params.first))
  );
  await t.step('add A B C', () => TrackPlayer.add(clips(t, ['A', 'B', 'C'])));
  await t.step('skip(1)', () => TrackPlayer.skip(1));
  const playing = playingWithin(t);
  await t.step('play', () => TrackPlayer.play());
  t.check('playing', (await playing) !== undefined);
  console.log(`[scenario] notification shows ${t.params.first}`);
  await t.wait(holdMs);
  if (t.params.then !== undefined) {
    await t.step(`updateOptions ${t.params.then}`, () =>
      TrackPlayer.updateOptions(options(t.params.then))
    );
    console.log(`[scenario] notification shows ${t.params.then}`);
    await t.wait(holdMs);
  }
  await t.step('reset', () => TrackPlayer.reset());
};

export const scenarios: Record<string, Scenario> = {
  'android-bad-indexes-reject': androidOnly(badIndexesReject),
  'android-reset-then-set-queue-unawaited': androidOnly(resetThenSetQueue),
  'android-setup-add-play-unawaited': androidOnly(setupAddPlayUnawaited),
  'android-media-key-jumps': androidOnly(mediaKeyJumps),
  'android-notification-capabilities': androidOnly(notificationCapabilities),
};
