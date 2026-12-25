import TrackPlayer, { Event, State } from 'react-native-tapedeck';

import type { Scenario, ScenarioContext } from './types';

// Media comes from `scripts/scenario-media.mjs`. Each run uses its own URLs,
// so nothing is cached or remembered from an earlier one.
function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}${path.includes('?') ? '&' : '?'}run=${Date.now()}`;
}

const setup = async (t: ScenarioContext) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache({ maxBytes: 200 * 1024 * 1024 })
  );
  await t.step('clearCache', () => TrackPlayer.clearCache());
};

async function playAndWait(t: ScenarioContext, label = 'play') {
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    20_000
  );
  await t.step(label, () => TrackPlayer.play());
  t.check(`${label} reaches playing`, (await playing) !== undefined);
}

async function waitForPosition(
  t: ScenarioContext,
  position: number,
  timeoutMs: number
) {
  const deadline = Date.now() + timeoutMs;
  let progress = TrackPlayer.getProgress();
  while (progress.position < position && Date.now() < deadline) {
    await t.wait(250);
    progress = TrackPlayer.getProgress();
  }
  return progress;
}

const statesSince = (t: ScenarioContext, mark: number) =>
  t
    .events()
    .slice(mark)
    .filter((recorded) => recorded.event === Event.PlaybackState)
    .map((recorded) => (recorded.payload as { state: State }).state);

// The start position belongs to the track it was given for, and to no other.
const startPosition =
  (path: string, cached = true): Scenario =>
  async (t) => {
    await (cached
      ? setup(t)
      : t.step('setupPlayer', () => TrackPlayer.setupPlayer()));
    await t.step('setQueue', () =>
      TrackPlayer.setQueue([
        { url: mediaUrl(t, '/vod.m4a?track=a'), title: 'A' },
        { url: mediaUrl(t, path), title: 'B' },
      ])
    );
    await t.step('skip(1, 30)', () => TrackPlayer.skip(1, 30));
    await playAndWait(t);
    const started = await waitForPosition(t, 30.5, 5_000);
    t.check(
      'B starts at 30',
      started.position >= 30 && started.position < 40,
      started
    );
    await t.step('skip(0)', () => TrackPlayer.skip(0));
    await t.wait(2_500);
    const next = TrackPlayer.getProgress();
    t.check('A starts at 0', next.position < 5, next);
    await t.step('reset', () => TrackPlayer.reset());
  };

const startPositionAfterPreload: Scenario = async (t) => {
  await t.step('setupPlayer', () =>
    TrackPlayer.setupPlayer({ cellularPreload: true })
  );
  await t.step('setQueue', () =>
    TrackPlayer.setQueue([
      { url: mediaUrl(t, '/vod.m4a?track=a'), title: 'A' },
      { url: mediaUrl(t, '/vod.m4a?track=b'), title: 'B' },
    ])
  );
  await playAndWait(t);
  await t.step('preloadNext(1)', () => TrackPlayer.preloadNext(1));
  await t.wait(2_000);
  await t.step('skip(1, 30)', () => TrackPlayer.skip(1, 30));
  const started = await waitForPosition(t, 30.5, 5_000);
  t.check(
    'B starts at 30',
    started.position >= 30 && started.position < 40,
    started
  );
  await t.step('reset', () => TrackPlayer.reset());
};

const startPositionOfSkippedTrack: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('setQueue', () =>
    TrackPlayer.setQueue([
      { url: mediaUrl(t, '/vod.m4a?track=a'), title: 'A' },
      { url: mediaUrl(t, '/vod.m4a?track=b&delay=2000'), title: 'B' },
    ])
  );
  await t.step('skip(1, 30), then skip(0)', async () => {
    await TrackPlayer.skip(1, 30);
    await TrackPlayer.skip(0);
  });
  await playAndWait(t);
  await t.wait(1_000);
  const progress = TrackPlayer.getProgress();
  t.check('A starts at 0', progress.position < 5, progress);
  await t.step('reset', () => TrackPlayer.reset());
};

// Skips that come faster than the items load end on the last track, with its
// audio. The tracks have different durations, which tells them apart.
const rapidSkips: Scenario = async (t) => {
  await setup(t);
  await t.step('setQueue', () =>
    TrackPlayer.setQueue([
      { url: mediaUrl(t, '/vod.m4a'), title: '120 s' },
      { url: mediaUrl(t, '/short.mp3'), title: '8 s' },
      { url: mediaUrl(t, '/long.mp3'), title: '60 s' },
    ])
  );
  await t.step('play', () => TrackPlayer.play());
  const durations = [120, 8, 60];
  for (let round = 0; round < 10; round++) {
    const last = round % 3;
    await t.step(`round ${round}`, async () => {
      for (let i = 0; i < 12; i++) TrackPlayer.skip(i % 3);
      await t.wait(round * 3);
      await TrackPlayer.skip((last + 1) % 3);
      await TrackPlayer.skip(last);
    });
    await t.wait(1_500);
    const { duration, position } = TrackPlayer.getProgress();
    const index = TrackPlayer.getActiveTrackIndex();
    t.check(
      `round ${round} plays track ${last}`,
      index === last &&
        Math.abs(duration - durations[last]!) < 1 &&
        position > 0,
      { index, duration, position }
    );
  }
  await t.step('reset', () => TrackPlayer.reset());
};

// A sync getter runs on the JS thread, so it cannot wait for the server.
const gettersDoNotBlock: Scenario = async (t) => {
  await setup(t);
  await t.step('add a track the server answers after 5 s', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/vod.m4a?delay=5000'), title: 'Slow' })
  );
  await t.step('play', () => TrackPlayer.play());
  let slowest = 0;
  for (let i = 0; i < 20; i++) {
    const startedAt = Date.now();
    TrackPlayer.getProgress();
    slowest = Math.max(slowest, Date.now() - startedAt);
    await t.wait(100);
  }
  t.check('getProgress returns within 500 ms', slowest < 500, { slowest });
  const progress = await waitForPosition(t, 1, 20_000);
  t.check('plays once the server answers', progress.position >= 1, progress);
  t.check('reports the duration', progress.duration > 115, progress);
  await t.step('reset', () => TrackPlayer.reset());
};

// `path` serves the cache download only in part, and range requests in full.
const downloadStops =
  (path: string): Scenario =>
  async (t) => {
    await setup(t);
    await t.step('add', () =>
      TrackPlayer.add({ url: mediaUrl(t, path), title: 'Stops' })
    );
    await playAndWait(t);
    // 160,000 bytes at 128 kbit/s are 10 s of audio.
    const progress = await waitForPosition(t, 14, 45_000);
    t.check('plays past the end of the download', progress.position >= 14, {
      progress,
      states: statesSince(t, 0),
    });
    const positions = t
      .events()
      .filter(({ event }) => event === Event.PlaybackProgressUpdated)
      .map(({ payload }) => (payload as { position: number }).position);
    t.log('positions', positions);
    t.check(
      'reports no error',
      !t.events().some(({ event }) => event === Event.PlaybackError)
    );
    await t.step('reset', () => TrackPlayer.reset());
  };

const withoutLength: Scenario = async (t) => {
  await setup(t);
  await t.step('add', () =>
    TrackPlayer.add({
      url: mediaUrl(t, '/long.mp3?nolength=1'),
      title: 'No length',
    })
  );
  await playAndWait(t);
  const progress = await waitForPosition(t, 5, 15_000);
  t.check('position advances', progress.position >= 5, progress);
  await t.step('reset', () => TrackPlayer.reset());
};

// The download finishes long before the player has read the file, so the
// player stops and resumes reading several times.
const fastDownload: Scenario = async (t) => {
  await setup(t);
  await t.step('add', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/large.wav'), title: 'Large' })
  );
  await t.step('setRate(2)', () => TrackPlayer.setRate(2));
  await playAndWait(t);
  const mark = t.events().length;
  const samples: { position: number; buffered: number }[] = [];
  for (let i = 0; i < 40; i++) {
    const { position, buffered } = TrackPlayer.getProgress();
    samples.push({ position, buffered });
    await t.wait(1_000);
  }
  t.log('samples', samples);
  t.check(
    'position keeps up with the clock',
    samples[39]!.position - samples[0]!.position > 70,
    { first: samples[0], last: samples[39] }
  );
  t.check(
    'never buffers again',
    statesSince(t, mark).length === 0,
    statesSince(t, mark)
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// The server holds back everything after 80,000 bytes, which are 5 s of audio,
// until 12 s after the first request. With `minBuffer` set the player starts
// right away and runs dry in between.
const stall =
  (whileWaiting?: 'pause'): Scenario =>
  async (t) => {
    await t.step('setupPlayer', () =>
      TrackPlayer.setupPlayer({ minBuffer: 15 })
    );
    await t.step('add', () =>
      TrackPlayer.add({
        url: mediaUrl(t, '/long.mp3?gap=80000&gapms=12000'),
        title: 'Runs dry',
      })
    );
    await playAndWait(t);
    const mark = t.events().length;
    const buffering = await t.waitForEvent(
      Event.PlaybackState,
      (payload) => payload.state === State.Buffering,
      10_000
    );
    const stalledAt = TrackPlayer.getProgress().position;
    t.check('buffers when the audio runs out', buffering !== undefined, {
      stalledAt,
      states: statesSince(t, mark),
    });
    t.check('still means to play', TrackPlayer.getPlayWhenReady());
    if (whileWaiting) {
      await t.step('pause', () => TrackPlayer.pause());
      await t.wait(12_000);
      const { position } = TrackPlayer.getProgress();
      t.check('stays paused', position - stalledAt < 0.5, position);
      const { state } = await TrackPlayer.getPlaybackState();
      t.check('reports no playing state', state !== State.Playing, state);
      await playAndWait(t, 'play again');
    }
    const progress = await waitForPosition(t, stalledAt + 3, 20_000);
    t.check('plays on by itself', progress.position >= stalledAt + 3, {
      progress,
      states: statesSince(t, mark),
    });
    t.check(
      'reports no error',
      !t.events().some(({ event }) => event === Event.PlaybackError)
    );
    await t.step('reset', () => TrackPlayer.reset());
  };

const progressBeforeState: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('updateOptions', () =>
    TrackPlayer.updateOptions({ progressUpdateEventInterval: 1 })
  );
  await t.step('add', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/short.m4a'), title: 'Short' })
  );
  const orderAround = (mark: number) =>
    t
      .events()
      .slice(mark)
      .filter(({ event }) =>
        [Event.PlaybackState, Event.PlaybackProgressUpdated].includes(event)
      )
      .map(({ event, payload }) =>
        event === Event.PlaybackState
          ? (payload as { state: State }).state
          : (payload as { position: number }).position
      );
  for (let i = 0; i < 5; i++) {
    await playAndWait(t, `play ${i}`);
    await t.wait(450);
    const mark = t.events().length;
    await t.step('pause', () => TrackPlayer.pause());
    await t.wait(300);
    const order = orderAround(mark);
    t.check(
      `pause ${i}: progress comes first`,
      order[order.length - 1] === State.Paused,
      order
    );
  }
  const mark = t.events().length;
  const ended = t.waitForEvent(Event.PlaybackQueueEnded, undefined, 15_000);
  await t.step('play to the end', () => TrackPlayer.play());
  await ended;
  await t.wait(500);
  const order = orderAround(mark);
  t.check(
    'end: progress comes first',
    order[order.length - 1] === State.Ended,
    order
  );
  await t.step('reset', () => TrackPlayer.reset());
};

export const scenarios: Record<string, Scenario> = {
  'ios-start-position': startPosition('/vod.m4a?track=b', false),
  'ios-start-position-without-length': startPosition(
    '/long.mp3?nolength=1',
    false
  ),
  'ios-start-position-after-preload': startPositionAfterPreload,
  'ios-start-position-of-skipped-track': startPositionOfSkippedTrack,
  'ios-cache-start-position': startPosition('/vod.m4a?track=b'),
  'ios-cache-start-position-without-length': startPosition(
    '/long.mp3?nolength=1'
  ),
  'ios-cache-rapid-skips': rapidSkips,
  'ios-cache-getters-do-not-block': gettersDoNotBlock,
  'ios-cache-download-hangs': downloadStops('/vod.m4a?hang=160000'),
  'ios-cache-download-drops': downloadStops('/long.mp3?drop=160000'),
  'ios-cache-without-length': withoutLength,
  'ios-cache-fast-download': fastDownload,
  'ios-progress-before-state': progressBeforeState,
  'ios-stall-resumes': stall(),
  'ios-stall-pause-while-waiting': stall('pause'),
};
