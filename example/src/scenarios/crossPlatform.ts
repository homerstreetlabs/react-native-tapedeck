import { Platform, TurboModuleRegistry, type TurboModule } from 'react-native';
import TrackPlayer, { Event, State, TrackType } from 'react-native-tapedeck';

// @ts-expect-error – sure we can import this
import pure from '../assets/resources/pure.m4a';
import type { Scenario, ScenarioContext } from './types';

// Media comes from a local HTTP server whose base URL is `params.media`. It
// serves `/vod.m4a` (120 s), `/short.m4a` (5 s), and an EVENT HLS playlist at
// `/live/<run>/index.m3u8` that gains a 2 s segment every 2 s. On Android,
// forward the port with `adb reverse`.
const LIVE_PAUSE_MS = 30_000;
const LIVE_CATCH_UP_S = 20;

function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}`;
}

function position() {
  return TrackPlayer.getProgress().position;
}

function settle(promise: Promise<unknown>) {
  return promise.then(
    () => 'resolved',
    (error: { code?: string }) => `rejected: ${error?.code ?? String(error)}`
  );
}

async function playAndWait(
  t: ScenarioContext,
  label: string,
  play: () => Promise<unknown> = () => TrackPlayer.play()
) {
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    30_000
  );
  await t.step(label, play);
  t.check(`${label} reaches playing`, (await playing) !== undefined);
}

async function pausedLiveStream(t: ScenarioContext, isLiveStream = true) {
  await t.step('setupPlayer live-edge', () =>
    TrackPlayer.setupPlayer({ liveResumeBehavior: 'live-edge' })
  );
  await t.step(`add live stream, isLiveStream ${isLiveStream}`, () =>
    TrackPlayer.add({
      url: mediaUrl(t, `/live/${Date.now()}/index.m3u8`),
      type: TrackType.HLS,
      isLiveStream,
      title: 'Live',
    })
  );
  await playAndWait(t, 'play');
  await t.wait(4_000);
  const paused = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Paused
  );
  await t.step('pause', () => TrackPlayer.pause());
  t.check('pause reaches paused', (await paused) !== undefined);
  const before = await t.step('position while paused', position);
  await t.wait(LIVE_PAUSE_MS);
  return before;
}

// N4: a repeat setupPlayer() resolves. On iOS the native module also resolves
// a repeat call that bypasses the JS memo, as after a JS reload.
const setupPlayerRepeat: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  const repeat = await t.step('setupPlayer again', () =>
    settle(TrackPlayer.setupPlayer())
  );
  t.check('repeat setupPlayer resolves', repeat === 'resolved', repeat);
  if (t.platform !== 'ios') return;
  const native = TurboModuleRegistry.getEnforcing<
    TurboModule & { setupPlayer(options: object): Promise<void> }
  >('TrackPlayer');
  const nativeRepeat = await t.step('native setupPlayer again', () =>
    settle(native.setupPlayer({}))
  );
  t.check(
    'native repeat setupPlayer resolves',
    nativeRepeat === 'resolved',
    nativeRepeat
  );
};

// V1: setPlayWhenReady(true) on a paused live item resumes at the live edge.
const liveEdgeSetPlayWhenReady: Scenario = async (t) => {
  const before = await pausedLiveStream(t);
  await playAndWait(t, 'setPlayWhenReady(true)', () =>
    TrackPlayer.setPlayWhenReady(true)
  );
  await t.wait(2_000);
  const after = await t.step('position after resume', position);
  t.check(
    'resume catches up to the live edge',
    after - before >= LIVE_CATCH_UP_S,
    {
      before,
      after,
    }
  );
};

// V1 (Android): the snap needs both the isLiveStream flag and a live window.
// A live stream without the flag resumes where it paused.
const liveEdgeUnmarkedStream: Scenario = async (t) => {
  if (t.platform !== 'android') {
    t.log('Android only');
    return;
  }
  const before = await pausedLiveStream(t, false);
  await playAndWait(t, 'play after pause');
  await t.wait(2_000);
  const after = await t.step('position after resume', position);
  t.check(
    'unmarked stream stays behind the live edge',
    after - before < LIVE_CATCH_UP_S,
    { before, after }
  );
};

// V1 (Android): an on-demand item wrongly marked isLiveStream resumes where it
// paused instead of restarting at 0.
const liveEdgeMarkedOnDemand: Scenario = async (t) => {
  if (t.platform !== 'android') {
    t.log('Android only');
    return;
  }
  await t.step('setupPlayer live-edge', () =>
    TrackPlayer.setupPlayer({ liveResumeBehavior: 'live-edge' })
  );
  await t.step('add on-demand track marked isLiveStream', () =>
    TrackPlayer.add({
      url: mediaUrl(t, '/vod.m4a'),
      isLiveStream: true,
      title: 'On demand',
    })
  );
  await playAndWait(t, 'play');
  await t.wait(8_000);
  const paused = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Paused
  );
  await t.step('pause', () => TrackPlayer.pause());
  t.check('pause reaches paused', (await paused) !== undefined);
  const before = await t.step('position while paused', position);
  await playAndWait(t, 'play after pause');
  await t.wait(1_000);
  const after = await t.step('position after resume', position);
  t.check('resume keeps the paused position', after >= before, {
    before,
    after,
  });
};

// N9: play() after stop() restarts the current item at 0 and keeps the queue.
// A seek after stop() wins; a seek before stop() does not survive it.
const stopThenPlay: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add two tracks', () =>
    TrackPlayer.add([
      { url: mediaUrl(t, '/vod.m4a'), title: 'A' },
      { url: mediaUrl(t, '/vod.m4a'), title: 'B' },
    ])
  );
  await playAndWait(t, 'play');
  await t.wait(8_000);

  await t.step('stop', () => TrackPlayer.stop());
  await t.wait(500);
  await playAndWait(t, 'play after stop');
  await t.wait(1_500);
  const restarted = await t.step('position after stop, play', position);
  t.check('stop, play restarts at 0', restarted < 4, restarted);
  const queue = TrackPlayer.getQueue().length;
  const index = TrackPlayer.getActiveTrackIndex();
  t.check('queue and index kept', queue === 2 && index === 0, { queue, index });

  await t.wait(4_000);
  await t.step('stop', () => TrackPlayer.stop());
  await t.wait(500);
  await t.step('seekTo(40) while stopped', () => TrackPlayer.seekTo(40));
  await playAndWait(t, 'play after stop, seek');
  await t.wait(1_500);
  const seeked = await t.step('position after stop, seek, play', position);
  t.check(
    'stop, seek, play keeps the seek',
    seeked >= 39 && seeked < 46,
    seeked
  );

  await t.step('seekTo(60) while playing', () => TrackPlayer.seekTo(60));
  await t.wait(1_500);
  await t.step('stop', () => TrackPlayer.stop());
  await t.wait(500);
  await playAndWait(t, 'play after seek, stop');
  await t.wait(1_500);
  const reset = await t.step('position after seek, stop, play', position);
  t.check('seek, stop, play restarts at 0', reset < 4, reset);

  if (t.platform === 'android') {
    await t.wait(1_000);
    await t.step('stop', () => TrackPlayer.stop());
    await t.wait(500);
    await t.step('seekBy(30) while stopped', () => TrackPlayer.seekBy(30));
    await playAndWait(t, 'play after stop, seekBy');
    await t.wait(1_500);
    const seekedBy = await t.step(
      'position after stop, seekBy, play',
      position
    );
    t.check(
      'stop, seekBy, play keeps the seek',
      seekedBy >= 30 && seekedBy < 40,
      seekedBy
    );
  }

  await t.step('reset', () => TrackPlayer.reset());
  await t.step('add short clip', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/short.m4a'), title: 'Short' })
  );
  const ended = t.waitForEvent(Event.PlaybackQueueEnded, undefined, 30_000);
  await playAndWait(t, 'play short clip');
  t.check('queue ends', (await ended) !== undefined);
  await t.step('stop after the queue ended', () => TrackPlayer.stop());
  await t.wait(500);
  await playAndWait(t, 'play after end, stop');
  await t.wait(1_000);
  const replayed = await t.step('position after end, stop, play', position);
  t.check('ended queue restarts at 0', replayed < 3, replayed);
};

// After the queue ends with repeat off, play() and setPlayWhenReady(true)
// restart the last item from the start. A seek while ended leaves the ended
// state: it plays on when playWhenReady is set, and a later play() keeps it.
const playFromEnded: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add two short clips', () =>
    TrackPlayer.add([
      { url: mediaUrl(t, '/short.m4a'), title: 'A' },
      { url: mediaUrl(t, '/short.m4a'), title: 'B' },
    ])
  );

  const ended = async (label: string, queueEnded: Promise<unknown>) => {
    t.check(`${label}: queue ends`, (await queueEnded) !== undefined);
    await t.wait(500);
    const { state } = await t.step(`state after ${label}`, () =>
      TrackPlayer.getPlaybackState()
    );
    t.check(`${label}: state is ended`, state === State.Ended, state);
  };

  // Plays from the end and checks it restarts the last item at `from`, then
  // waits for the queue to end again.
  const resume = async (
    label: string,
    action: () => Promise<unknown>,
    from = 0
  ) => {
    const queueEnded = t.waitForEvent(
      Event.PlaybackQueueEnded,
      undefined,
      30_000
    );
    await playAndWait(t, label, action);
    await t.wait(1_000);
    const at = await t.step(`position after ${label}`, position);
    t.check(`${label} plays from ${from}`, at >= from && at < from + 2.5, at);
    const index = TrackPlayer.getActiveTrackIndex();
    t.check(`${label} keeps the last item`, index === 1, index);
    await ended(label, queueEnded);
  };

  const firstEnd = t.waitForEvent(Event.PlaybackQueueEnded, undefined, 30_000);
  await playAndWait(t, 'play');
  await ended('first pass', firstEnd);

  await resume('play after the end', () => TrackPlayer.play());
  await resume('setPlayWhenReady(true) after the end', () =>
    TrackPlayer.setPlayWhenReady(true)
  );
  await resume('seekTo(1) after the end', () => TrackPlayer.seekTo(1), 1);

  await t.step('pause after the end', () => TrackPlayer.pause());
  await t.step('seekTo(2) while ended and paused', () => TrackPlayer.seekTo(2));
  await t.wait(1_000);
  const { state } = await t.step('state after the paused seek', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('the seek leaves the ended state', state !== State.Ended, state);
  await resume('play after pause, seek', () => TrackPlayer.play(), 2);

  // Skipping to the current index replays it, from ended as from playing.
  await resume('skip(1) after the end', () => TrackPlayer.skip(1));

  await t.step('pause after the skip', () => TrackPlayer.pause());
  await t.step('skip(1) while ended and paused', () => TrackPlayer.skip(1));
  await t.wait(1_000);
  const skipped = await t.step('state after the paused skip', async () => ({
    ...(await TrackPlayer.getPlaybackState()),
    position: await position(),
  }));
  t.check(
    'the paused skip leaves the ended state',
    skipped.state !== State.Ended,
    skipped.state
  );
  t.check('the paused skip rewinds', skipped.position < 0.5, skipped.position);
  await resume('play after pause, skip', () => TrackPlayer.play());

  await t.step('reset', () => TrackPlayer.reset());
};

// A one-item queue of a 78 min episode that runs out after a seek near its
// end. The state stays ended. On iOS the item stops short of the duration
// AVPlayer estimates for an mp3 without a Xing header, and a paused
// timeControlStatus or a late playbackLikelyToKeepUp must not move the
// player out of ended. play() then restarts the episode from 0. Only a
// local file shows this, so the iOS Simulator plays the media server's file
// from the host file system. `params.episode` overrides the URL.
const longEpisodeEnds: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  const url = await t.step('episode url', async () => {
    if (typeof t.params.episode === 'string') return t.params.episode;
    if (Platform.OS !== 'ios') return mediaUrl(t, '/episode.mp3');
    const dir = await (await fetch(mediaUrl(t, '/dir'))).text();
    return `file://${dir}/episode.mp3`;
  });
  await t.step('add the episode', () =>
    TrackPlayer.add({ url, title: 'Episode' })
  );

  const states = () =>
    t
      .events()
      .filter((e) => e.event === Event.PlaybackState)
      .map((e) => (e.payload as { state: State }).state);

  // Runs `toEnd` and waits for the queue to end, then checks that the
  // state settles on ended with nothing after it.
  const runOut = async (label: string, toEnd: () => Promise<unknown>) => {
    const queueEnded = t.waitForEvent(
      Event.PlaybackQueueEnded,
      undefined,
      60_000
    );
    await t.step(label, toEnd);
    t.check(`${label}: queue ends`, (await queueEnded) !== undefined);
    const before = states().length;
    await t.wait(3_000);
    const after = states().slice(before - 1);
    t.check(
      `${label}: state stays ended`,
      after.every((s) => s === State.Ended),
      after
    );
    const { state } = await t.step(`state after ${label}`, () =>
      TrackPlayer.getPlaybackState()
    );
    t.check(`${label}: state is ended`, state === State.Ended, state);
  };

  const restart = async (label: string) => {
    await playAndWait(t, label);
    await t.wait(1_500);
    const at = await t.step(`position after ${label}`, position);
    t.check(`${label} plays from 0`, at >= 0 && at < 4, at);
  };

  await playAndWait(t, 'play');
  const duration = await t.step('duration', async () => {
    for (let i = 0; i < 20; i++) {
      const d = TrackPlayer.getProgress().duration;
      if (d > 0) return d;
      await t.wait(250);
    }
    return 0;
  });
  t.check('duration is about 78 min', duration > 4600, duration);

  await runOut('seek to 4 s before the end', () =>
    TrackPlayer.seekTo(duration - 4)
  );
  await restart('play after the natural end');

  // Scrub to the end, then skip back while ended.
  await runOut('scrub to the end', () => TrackPlayer.seekTo(duration));
  await t.step('seekBy(-10) while ended', () => TrackPlayer.seekBy(-10));
  await t.wait(2_000);
  const resumed = await t.step('position after seekBy(-10)', position);
  t.check(
    'seekBy(-10) while ended plays on from the new position',
    resumed > duration - 10 && resumed < duration,
    resumed
  );
  const { state } = await t.step('state after seekBy(-10)', () =>
    TrackPlayer.getPlaybackState()
  );
  t.check('seekBy(-10) leaves ended', state === State.Playing, state);

  await runOut('play on to the end', () => Promise.resolve());
  await restart('play after the second end');

  await t.step('reset', () => TrackPlayer.reset());
};

// Android: play() on an empty queue latches playWhenReady, so the next add()
// starts playing without a second play() call.
const playEmptyQueueLatches: Scenario = async (t) => {
  if (t.platform !== 'android') {
    t.log('Android only');
    return;
  }
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  const queued = TrackPlayer.getQueue().length;
  t.check('queue is empty', queued === 0, queued);
  const latched = t.waitForEvent(
    Event.PlaybackPlayWhenReadyChanged,
    (payload) => payload.playWhenReady,
    10_000
  );
  await t.step('play on an empty queue', () => TrackPlayer.play());
  t.check('play latches playWhenReady', (await latched) !== undefined);
  t.check('getPlayWhenReady is true', TrackPlayer.getPlayWhenReady());
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    30_000
  );
  await t.step('add one track', () =>
    TrackPlayer.add({ url: pure, title: 'Empty queue' })
  );
  t.check(
    'added track starts without a second play',
    (await playing) !== undefined
  );
};

const titled = (t: ScenarioContext, titles: string[], path = '/vod.m4a') =>
  titles.map((title) => ({ url: mediaUrl(t, `${path}?${title}`), title }));

// Runs one move while a track plays, and checks that the track stays the
// active one and plays on.
async function moveWhilePlaying(
  t: ScenarioContext,
  [from, to]: [from: number, to: number],
  expected: { queue: string; index: number; active: string }
) {
  const label = `move(${from}, ${to})`;
  const before = position();
  const mark = t.events().length;
  await t.step(label, () => TrackPlayer.move(from, to));
  const queue = TrackPlayer.getQueue()
    .map((item) => item.title)
    .join('');
  const index = TrackPlayer.getActiveTrackIndex();
  t.check(
    `${label} gives ${expected.queue} with index ${expected.index}`,
    queue === expected.queue && index === expected.index,
    { queue, index }
  );
  await t.wait(1_000);
  const active = (await TrackPlayer.getActiveTrack())?.title;
  t.check(
    `${label} keeps ${expected.active} active`,
    active === expected.active,
    { active }
  );
  const after = position();
  t.check(
    `${label} plays on`,
    TrackPlayer.isPlaying() && after > before && after < before + 10,
    { before, after }
  );
  const interruptions = t
    .events()
    .slice(mark)
    .filter(
      ({ event }) =>
        event === Event.PlaybackActiveTrackChanged ||
        event === Event.PlaybackState
    );
  t.check(
    `${label} sends no track or state change`,
    interruptions.length === 0,
    interruptions
  );
}

const moveKeepsActiveTrack: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('setQueue A B C D', () =>
    TrackPlayer.setQueue(titled(t, ['A', 'B', 'C', 'D']))
  );
  await t.step('skip to B', () => TrackPlayer.skip(1));
  await playAndWait(t, 'play');
  await t.wait(2_000);
  const active = 'B';
  await moveWhilePlaying(t, [3, 0], { queue: 'DABC', index: 2, active });
  await moveWhilePlaying(t, [0, 3], { queue: 'ABCD', index: 1, active });
  await moveWhilePlaying(t, [2, 3], { queue: 'ABDC', index: 1, active });
  await moveWhilePlaying(t, [1, 2], { queue: 'ADBC', index: 2, active });
  await moveWhilePlaying(t, [2, 99], { queue: 'ADCB', index: 3, active });
  await moveWhilePlaying(t, [3, 0], { queue: 'BADC', index: 0, active });
  await moveWhilePlaying(t, [3, 0], { queue: 'CBAD', index: 1, active });
  await moveWhilePlaying(t, [3, 0], { queue: 'DCBA', index: 2, active });

  const changed = t.waitForEvent(
    Event.PlaybackActiveTrackChanged,
    undefined,
    10_000
  );
  await t.step('skipToNext', () => TrackPlayer.skipToNext());
  const payload = await changed;
  t.check(
    'the next change goes from B at 2 to A at 3',
    payload?.lastTrack?.title === 'B' &&
      payload.lastIndex === 2 &&
      payload.track?.title === 'A' &&
      payload.index === 3,
    payload
  );
};

async function skipReportsLast(
  t: ScenarioContext,
  index: number,
  last: { index: number; title: string }
) {
  const changed = t.waitForEvent(Event.PlaybackActiveTrackChanged);
  await t.step(`skip(${index})`, () => TrackPlayer.skip(index));
  const payload = await changed;
  t.check(
    `skip(${index}) reports ${last.title} at ${last.index} as the last track`,
    payload?.lastIndex === last.index &&
      payload.lastTrack?.title === last.title,
    payload
  );
}

// Adding or removing a track before the active one shifts its index without a
// track change.
const editBeforeActiveTrack: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('setQueue A B', () =>
    TrackPlayer.setQueue(titled(t, ['A', 'B']))
  );
  await t.step('skip to B', () => TrackPlayer.skip(1));
  await playAndWait(t, 'play');
  await t.step('add X at 0', () => TrackPlayer.add(titled(t, ['X']), 0));
  const added = TrackPlayer.getActiveTrackIndex();
  t.check('add before the active track gives index 2', added === 2, { added });
  await skipReportsLast(t, 0, { index: 2, title: 'B' });
  await skipReportsLast(t, 2, { index: 0, title: 'X' });
  await t.step('remove(0)', () => TrackPlayer.remove(0));
  const removed = TrackPlayer.getActiveTrackIndex();
  t.check('remove before the active track gives index 1', removed === 1, {
    removed,
  });
  await skipReportsLast(t, 0, { index: 1, title: 'B' });
};

const moveInOneTrackQueue: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('setQueue A', () => TrackPlayer.setQueue(titled(t, ['A'])));
  await playAndWait(t, 'play');
  await t.wait(3_000);
  const expected = { queue: 'A', index: 0, active: 'A' };
  await moveWhilePlaying(t, [0, 0], expected);
  await moveWhilePlaying(t, [0, 5], expected);
};

// The preloaded track is 5 s long and the one moved in front of it 60 s, so
// the duration tells which of them is loaded.
const moveAfterPreload: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('setQueue A B C', () =>
    TrackPlayer.setQueue([
      ...titled(t, ['A']),
      ...titled(t, ['B'], '/short.m4a'),
      ...titled(t, ['C'], '/long.mp3'),
    ])
  );
  await playAndWait(t, 'play');
  await t.step('preload B', () => TrackPlayer.preloadNext(1));
  await t.wait(2_000);
  await moveWhilePlaying(t, [2, 1], { queue: 'ACB', index: 0, active: 'A' });
  await t.step('skipToNext', () => TrackPlayer.skipToNext());
  await t.wait(3_000);
  const active = (await TrackPlayer.getActiveTrack())?.title;
  const { duration } = TrackPlayer.getProgress();
  t.check(
    'C plays, not the preloaded B',
    active === 'C' && Math.abs(duration - 60) < 2 && TrackPlayer.isPlaying(),
    { active, duration }
  );
};

export const scenarios: Record<string, Scenario> = {
  'cross-setup-player-repeat': setupPlayerRepeat,
  'cross-live-edge-set-play-when-ready': liveEdgeSetPlayWhenReady,
  'cross-live-edge-unmarked-stream': liveEdgeUnmarkedStream,
  'cross-live-edge-marked-on-demand': liveEdgeMarkedOnDemand,
  'cross-stop-then-play': stopThenPlay,
  'cross-play-from-ended': playFromEnded,
  'cross-long-episode-ends': longEpisodeEnds,
  'cross-play-empty-queue-latches': playEmptyQueueLatches,
  'cross-move-keeps-active-track': moveKeepsActiveTrack,
  'cross-edit-before-active-track': editBeforeActiveTrack,
  'cross-move-in-one-track-queue': moveInOneTrackQueue,
  'cross-move-after-preload': moveAfterPreload,
};
