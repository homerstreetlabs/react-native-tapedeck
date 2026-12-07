import TrackPlayer, {
  Event,
  State,
  TrackType,
} from '@anojht/react-native-audio-player';

import type { Scenario, ScenarioContext } from './types';

// Media comes from `scripts/scenario-media.mjs`.
function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}`;
}

const CACHE = { maxBytes: 64 * 1024 * 1024 };

async function playAndWait(t: ScenarioContext, label: string) {
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    20_000
  );
  await t.step(label, () => TrackPlayer.play());
  t.check(`${label} reaches playing`, (await playing) !== undefined);
}

async function waitForStats(
  t: ScenarioContext,
  done: (
    stats: Awaited<ReturnType<typeof TrackPlayer.getCacheStats>>
  ) => boolean
) {
  const deadline = Date.now() + 20_000;
  let stats = await TrackPlayer.getCacheStats();
  while (!done(stats) && Date.now() < deadline) {
    await t.wait(500);
    stats = await TrackPlayer.getCacheStats();
  }
  return stats;
}

// Each play of a URL counts one miss or one hit, however many byte ranges
// the player reads, and a seek within a cached file counts nothing.
const cacheStatsPerPlay: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  await t.step('clearCache', () => TrackPlayer.clearCache());
  const url = mediaUrl(t, `/vod.m4a?run=${Date.now()}`);

  await t.step('add', () => TrackPlayer.add({ url, title: 'Counted' }));
  await playAndWait(t, 'first play');
  const first = await t.step('wait for the download', () =>
    waitForStats(t, (stats) => stats.itemCount === 1)
  );
  t.check('first play is cached', first.itemCount === 1, first);
  t.check('first play counts one miss', first.misses === 1, first);
  t.check('first play counts no hit', first.hits === 0, first);

  await t.step('reset', () => TrackPlayer.reset());
  await t.step('add again', () => TrackPlayer.add({ url, title: 'Counted' }));
  await playAndWait(t, 'second play');
  await t.step('seekTo(60)', () => TrackPlayer.seekTo(60));
  await t.wait(1_500);
  await t.step('seekTo(10)', () => TrackPlayer.seekTo(10));
  await t.wait(1_500);
  const second = await t.step('getCacheStats', () =>
    TrackPlayer.getCacheStats()
  );
  t.check('second play counts one hit', second.hits === 1, second);
  t.check('second play counts no miss', second.misses === 1, second);
  await t.step('reset', () => TrackPlayer.reset());
};

// Live streams and HLS are not preloaded on iOS. `preloadNext` reports each
// as a `PreloadFailed`, as Android does for a track it cannot preload. The
// preloader does not report completion for an item no player is loading, so
// the file is only checked not to fail.
const preloadReportsSkipped: Scenario = async (t) => {
  await t.step('setupPlayer', () =>
    TrackPlayer.setupPlayer({ cellularPreload: true })
  );
  await t.step('reset', () => TrackPlayer.reset());
  await t.step('add', () =>
    TrackPlayer.add([
      { url: mediaUrl(t, '/vod.m4a'), title: 'Current' },
      { url: mediaUrl(t, '/icy'), title: 'Radio', isLiveStream: true },
      {
        url: mediaUrl(t, `/live/${Date.now()}/index.m3u8`),
        title: 'HLS',
        type: TrackType.HLS,
      },
      { url: mediaUrl(t, '/short.m4a'), title: 'Next file' },
    ])
  );
  const failedFor = (index: number) =>
    t.waitForEvent(
      Event.PreloadFailed,
      (payload) => payload.trackIndex === index,
      10_000
    );
  const live = failedFor(1);
  const hls = failedFor(2);
  await t.step('preloadNext(3)', () => TrackPlayer.preloadNext(3));
  const [liveFailed, hlsFailed] = await Promise.all([live, hls]);
  await t.wait(3_000);
  const isSkip = (payload: typeof liveFailed) =>
    payload?.reason === 'unknown' && typeof payload.error === 'string';
  t.check('live stream reports PreloadFailed', isSkip(liveFailed), liveFailed);
  t.check('HLS reports PreloadFailed', isSkip(hlsFailed), hlsFailed);
  const failedFile = t
    .events()
    .some(
      (recorded) =>
        recorded.event === Event.PreloadFailed &&
        (recorded.payload as { trackIndex: number }).trackIndex === 3
    );
  t.check('the file does not fail', !failedFile);
  await t.step('reset', () => TrackPlayer.reset());
};

// `publishCount` counts `setBrowseTree` calls for one root id across
// launches and restarts at 1 for a new root id. Run `-first`, then `-relaunch`
// in a new launch.
const ROOT = 'publish-count-root';

const noResolver = async () => [];

async function publish(t: ScenarioContext, rootId: string) {
  await t.step(`setBrowseTree(${rootId})`, () =>
    TrackPlayer.setBrowseTree(rootId, noResolver)
  );
  return t.step('getBrowseTreeInfo', () => TrackPlayer.getBrowseTreeInfo());
}

const publishCountFirst: Scenario = async (t) => {
  await t.step('clearBrowseTree', () => TrackPlayer.clearBrowseTree());
  const cleared = await t.step('getBrowseTreeInfo', () =>
    TrackPlayer.getBrowseTreeInfo()
  );
  t.check('cleared tree has no count', cleared.publishCount === undefined, {
    cleared,
  });
  const once = await publish(t, ROOT);
  t.check('first publish counts 1', once.publishCount === 1, once);
  const twice = await publish(t, ROOT);
  t.check('second publish counts 2', twice.publishCount === 2, twice);
};

const publishCountRelaunch: Scenario = async (t) => {
  const restored = await t.step('getBrowseTreeInfo', () =>
    TrackPlayer.getBrowseTreeInfo()
  );
  t.check('count survives the relaunch', restored.publishCount === 2, {
    restored,
  });
  const third = await publish(t, ROOT);
  t.check('third publish counts 3', third.publishCount === 3, third);
  const other = await publish(t, `${ROOT}-other`);
  t.check('a new root id restarts at 1', other.publishCount === 1, other);
  await t.step('clearBrowseTree', () => TrackPlayer.clearBrowseTree());
};

export const scenarios: Record<string, Scenario> = {
  'ios-cache-stats-per-play': cacheStatsPerPlay,
  'ios-preload-reports-skipped': preloadReportsSkipped,
  'ios-browse-publish-count-first': publishCountFirst,
  'ios-browse-publish-count-relaunch': publishCountRelaunch,
};
