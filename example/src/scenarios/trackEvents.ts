import TrackPlayer, {
  Event,
  RepeatMode,
  State,
  type PlaybackActiveTrackChangedEvent,
} from '@anojht/react-native-audio-player';

import type { Scenario, ScenarioContext } from './types';

// Media comes from `scripts/scenario-media.mjs`, whose base URL is
// `params.media`. `/tiny.m4a` is 3 s long, so a track ends quickly.
const CLIP_S = 3;

function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}`;
}

const clips = (t: ScenarioContext, titles: string[]) =>
  titles.map((title) => ({
    url: mediaUrl(t, `/tiny.m4a?${title}`),
    title,
    artist: 'Scenario',
  }));

const changed = (
  t: ScenarioContext,
  predicate: (payload: PlaybackActiveTrackChangedEvent) => boolean = () => true,
  timeoutMs = 10_000
) => t.waitForEvent(Event.PlaybackActiveTrackChanged, predicate, timeoutMs);

function summary(payload: PlaybackActiveTrackChangedEvent | undefined) {
  if (!payload) return undefined;
  return {
    reason: payload.reason,
    index: payload.index,
    lastIndex: payload.lastIndex,
    track: payload.track?.title,
    lastTrack: payload.lastTrack?.title,
    lastPosition: payload.lastPosition,
  };
}

// Checks every change an action emits: all carry `reason`, and the last
// one matches the other expected fields. `setQueue` on iOS emits one change
// as it clears the queue and another for the new track.
async function expectChange(
  t: ScenarioContext,
  label: string,
  action: () => Promise<unknown>,
  expected: Partial<ReturnType<typeof summary> & object>
) {
  const first = changed(t);
  const mark = t.events().length;
  await t.step(label, action);
  await first;
  await t.wait(750);
  const got = t
    .events()
    .slice(mark)
    .filter((recorded) => recorded.event === Event.PlaybackActiveTrackChanged)
    .map((recorded) => summary(recorded.payload as never)!);
  const last = got[got.length - 1];
  const { reason, ...rest } = expected;
  const pass =
    last !== undefined &&
    got.every((payload) => reason === undefined || payload.reason === reason) &&
    Object.entries(rest).every(
      ([key, value]) => last[key as keyof typeof last] === value
    );
  t.check(`${label} reports ${JSON.stringify(expected)}`, pass, got);
  return last;
}

async function playing(t: ScenarioContext) {
  const started = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    20_000
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('reaches playing', (await started) !== undefined);
}

const reasonSeek: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add A B C D', () =>
    TrackPlayer.add(clips(t, ['A', 'B', 'C', 'D']))
  );
  await playing(t);
  await expectChange(t, 'skip(2)', () => TrackPlayer.skip(2), {
    reason: 'seek',
    index: 2,
    lastIndex: 0,
  });
  await expectChange(t, 'skipToNext', () => TrackPlayer.skipToNext(), {
    reason: 'seek',
    index: 3,
    lastIndex: 2,
  });
  await expectChange(t, 'skipToPrevious', () => TrackPlayer.skipToPrevious(), {
    reason: 'seek',
    index: 2,
    lastIndex: 3,
  });
  await expectChange(t, 'skip(0)', () => TrackPlayer.skip(0), {
    reason: 'seek',
    index: 0,
    lastIndex: 2,
  });
  await expectChange(t, 'skip(3) after skip(0)', () => TrackPlayer.skip(3), {
    reason: 'seek',
    index: 3,
    lastIndex: 0,
    lastTrack: 'A',
  });
  await t.step('reset', () => TrackPlayer.reset());
};

const reasonAuto: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add A B', () => TrackPlayer.add(clips(t, ['A', 'B'])));
  const auto = changed(t, (payload) => payload.index === 1, 15_000);
  await playing(t);
  const got = summary(await auto);
  t.check(
    'A ending moves to B with reason auto',
    got?.reason === 'auto' && got.lastIndex === 0,
    got
  );
  t.check(
    'lastPosition is about the clip length',
    got !== undefined && got.lastPosition > CLIP_S - 1,
    got
  );
  await t.step('reset', () => TrackPlayer.reset());
};

const reasonPlaylistChanged: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await expectChange(
    t,
    'add into an empty queue',
    () => TrackPlayer.add(clips(t, ['A', 'B', 'C'])),
    { reason: 'playlistChanged', index: 0 }
  );
  await expectChange(t, 'remove(0)', () => TrackPlayer.remove(0), {
    reason: 'playlistChanged',
    lastIndex: 0,
    lastTrack: 'A',
    track: 'B',
  });
  await expectChange(
    t,
    'setQueue',
    () => TrackPlayer.setQueue(clips(t, ['X', 'Y'])),
    { reason: 'playlistChanged', index: 0, track: 'X' }
  );
  await expectChange(t, 'load', () => TrackPlayer.load(clips(t, ['L'])[0]!), {
    reason: 'playlistChanged',
    track: 'L',
  });
  await expectChange(t, 'reset', () => TrackPlayer.reset(), {
    reason: 'playlistChanged',
    index: undefined,
  });
};

// Removing the only track empties the queue. The event still names the
// track that was active.
const removeLastTrack: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add A', () => TrackPlayer.add(clips(t, ['A'])));
  await playing(t);
  await expectChange(t, 'remove(0)', () => TrackPlayer.remove(0), {
    reason: 'playlistChanged',
    index: undefined,
    lastIndex: 0,
    lastTrack: 'A',
  });
};

function repeatLoops(mode: RepeatMode, titles: string[]): Scenario {
  return async (t) => {
    await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
    await t.step(`add ${titles.join(' ')}`, () =>
      TrackPlayer.add(clips(t, titles))
    );
    await t.step(`setRepeatMode(${RepeatMode[mode]})`, () =>
      TrackPlayer.setRepeatMode(mode)
    );
    await playing(t);
    for (const loop of [1, 2]) {
      const got = summary(
        await changed(t, (payload) => payload.reason === 'repeat', 15_000)
      );
      t.check(
        `loop ${loop} reports repeat on the same index`,
        got !== undefined && got.index === 0 && got.lastIndex === 0,
        got
      );
      t.check(
        `loop ${loop} lastPosition is about the clip length`,
        got !== undefined && got.lastPosition > CLIP_S - 1,
        got
      );
    }
    const others = t
      .events()
      .filter((recorded) => recorded.event === Event.PlaybackActiveTrackChanged)
      .map((recorded) => summary(recorded.payload as never))
      .filter((payload) => payload?.reason === 'auto');
    t.check('no auto change while looping', others.length === 0, others);
    await t.step('reset', () => TrackPlayer.reset());
  };
}

// Arming an end-of-track timer must not fire it at once. It pauses when
// the current track ends.
const sleepEndOfTrack: Scenario = async (t) => {
  if (t.platform === 'web') {
    t.log('The web player has no sleep timer');
    return;
  }
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add A B', () => TrackPlayer.add(clips(t, ['A', 'B'])));
  await playing(t);
  const expired = t.waitForEvent(Event.SleepTimerExpired, undefined, 15_000);
  const armedAt = Date.now();
  await t.step('setSleepTimer endOfTrack', () =>
    TrackPlayer.setSleepTimer({ type: 'endOfTrack' })
  );
  await t.wait(1_000);
  const early = t
    .events()
    .some((recorded) => recorded.event === Event.SleepTimerExpired);
  t.check('timer has not fired 1 s after arming', !early);
  const state = await t.step('state 1 s after arming', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('still playing 1 s after arming', state.state === State.Playing);
  t.check('timer fires', (await expired) !== undefined);
  const firedAfterMs = Date.now() - armedAt;
  t.check('fires near the end of the 3 s clip', firedAfterMs > 1_000, {
    firedAfterMs,
  });
  await t.wait(500);
  const after = await t.step('state after expiry', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('paused after expiry', after.state !== State.Playing, after);
  await t.step('reset', () => TrackPlayer.reset());
};

const sleepEndOfTrackRepeat: Scenario = async (t) => {
  if (t.platform === 'web') {
    t.log('The web player has no sleep timer');
    return;
  }
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add A', () => TrackPlayer.add(clips(t, ['A'])));
  await t.step('setRepeatMode(Track)', () =>
    TrackPlayer.setRepeatMode(RepeatMode.Track)
  );
  await playing(t);
  const expired = t.waitForEvent(Event.SleepTimerExpired, undefined, 15_000);
  await t.step('setSleepTimer endOfTrack', () =>
    TrackPlayer.setSleepTimer({ type: 'endOfTrack' })
  );
  t.check('timer fires at the end of the loop', (await expired) !== undefined);
  await t.wait(1_000);
  const after = await t.step('state after expiry', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('paused after expiry', after.state !== State.Playing, after);
  await t.step('reset', () => TrackPlayer.reset());
};

// An async listener that rejects is caught. In development the library
// warns with the event's name, and nothing reports an unhandled rejection.
const asyncListenerRejects: Scenario = async (t) => {
  const warnings: string[] = [];
  const original = { warn: console.warn, error: console.error };
  const capture =
    (forward: (...args: unknown[]) => void) =>
    (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
      forward(...args);
    };
  console.warn = capture(original.warn);
  console.error = capture(original.error);
  try {
    await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
    const subscription = TrackPlayer.addEventListener(
      Event.PlaybackActiveTrackChanged,
      async () => {
        await Promise.resolve();
        throw new Error('scenario listener rejected');
      }
    );
    await t.step('add A', () => TrackPlayer.add(clips(t, ['A'])));
    await t.wait(2_000);
    subscription.remove();
  } finally {
    console.warn = original.warn;
    console.error = original.error;
  }
  t.log('console output', warnings);
  t.check(
    'warning names the event',
    warnings.some(
      (line) =>
        line.includes(Event.PlaybackActiveTrackChanged) &&
        line.includes('scenario listener rejected')
    ),
    warnings
  );
  t.check(
    'no unhandled rejection reported',
    !warnings.some((line) => /unhandled/i.test(line)),
    warnings
  );
  await t.step('reset', () => TrackPlayer.reset());
};

export const scenarios: Record<string, Scenario> = {
  'cross-reason-seek': reasonSeek,
  'cross-reason-auto': reasonAuto,
  'cross-reason-playlist-changed': reasonPlaylistChanged,
  'cross-reason-remove-last-track': removeLastTrack,
  'cross-reason-repeat-track': repeatLoops(RepeatMode.Track, ['A', 'B']),
  'cross-reason-repeat-queue-one-track': repeatLoops(RepeatMode.Queue, ['A']),
  'cross-sleep-end-of-track': sleepEndOfTrack,
  'cross-sleep-end-of-track-repeat': sleepEndOfTrackRepeat,
  'cross-async-listener-rejects': asyncListenerRejects,
};
