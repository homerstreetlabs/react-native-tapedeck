import TrackPlayer, {
  Event,
  State,
  TrackType,
} from '@anojht/react-native-audio-player';

import type { Scenario, ScenarioContext } from './types';

// Media comes from `scripts/scenario-media.mjs`. `/requests` lists every
// request it served, and DELETE clears the list. `/icy` is an endless MP3
// stream without a Content-Length that sends Windows-1252 ICY titles.
function mediaUrl(t: ScenarioContext, path: string) {
  const base =
    typeof t.params.media === 'string'
      ? t.params.media
      : 'http://127.0.0.1:8093';
  return `${base}${path}`;
}

const CACHE = { maxBytes: 64 * 1024 * 1024 };

const stripToken = (url: string) => url.replace(/[?&]token=[^&]*/, '');

interface ServedRequest {
  method: string;
  url: string;
  range?: string;
}

// On iOS the player opens the original URL before the cache takes the
// item over, which costs a 2-byte probe. Anything more is a download.
const downloads = (requests: ServedRequest[], path: string) =>
  requests.filter(
    (request) => request.url.startsWith(path) && request.range !== 'bytes=0-1'
  );

async function served(t: ScenarioContext, clear = false) {
  const response = await fetch(mediaUrl(t, '/requests'), {
    method: clear ? 'DELETE' : 'GET',
  });
  return (await response.json()) as ServedRequest[];
}

const settle = (promise: Promise<unknown>) =>
  promise.then(
    () => 'resolved',
    (error: { code?: string }) => `rejected: ${error?.code ?? String(error)}`
  );

async function playAndWait(t: ScenarioContext, label = 'play') {
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    20_000
  );
  await t.step(label, () => TrackPlayer.play());
  const reached = (await playing) !== undefined;
  t.check(`${label} reaches playing`, reached);
  return reached;
}

async function waitForCachedItems(t: ScenarioContext, count: number) {
  const deadline = Date.now() + 20_000;
  let stats = await TrackPlayer.getCacheStats();
  while (stats.itemCount < count && Date.now() < deadline) {
    await t.wait(500);
    stats = await TrackPlayer.getCacheStats();
  }
  return stats;
}

// A live URL without a Content-Length rejects quickly instead of
// downloading without end. A normal MP3 succeeds.
const prefetchLiveAndMp3: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  await t.step('clearCache', () => TrackPlayer.clearCache());
  const startedAt = Date.now();
  const live = await t.step('prefetch live', () =>
    settle(TrackPlayer.prefetch(mediaUrl(t, '/icy')))
  );
  const liveMs = Date.now() - startedAt;
  t.check(
    'live prefetch rejects prefetch_failed',
    live === 'rejected: prefetch_failed',
    live
  );
  t.check('live prefetch rejects within 5 s', liveMs < 5_000, { liveMs });
  const mp3 = await t.step('prefetch mp3', () =>
    settle(TrackPlayer.prefetch(mediaUrl(t, '/short.mp3')))
  );
  t.check('mp3 prefetch resolves', mp3 === 'resolved', mp3);
  const stats = await t.step('getCacheStats', () =>
    TrackPlayer.getCacheStats()
  );
  t.check('one item cached', stats.itemCount === 1, stats);
};

// With a cacheKeyTransform that strips a token, prefetch requests the full
// URL, and playing the same track under another token reads the cache.
const prefetchKeepsToken: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache with token-stripping key', () =>
    TrackPlayer.configureAudioCache({ ...CACHE, cacheKeyTransform: stripToken })
  );
  await t.step('clearCache', () => TrackPlayer.clearCache());
  await t.step('clear request log', () => served(t, true));
  await t.step('prefetch ?token=first', () =>
    TrackPlayer.prefetch(mediaUrl(t, '/short.mp3?token=first'))
  );
  const prefetched = await t.step('request log', () => served(t));
  t.check(
    'prefetch requested the URL with its token',
    prefetched.some((request) => request.url.includes('token=first')) &&
      prefetched.every((request) => request.url.includes('token=first')),
    prefetched
  );
  await t.step('clear request log', () => served(t, true));
  await t.step('add ?token=second', () =>
    TrackPlayer.add({
      url: mediaUrl(t, '/short.mp3?token=second'),
      title: 'Cached',
    })
  );
  await playAndWait(t);
  await t.wait(2_000);
  const played = await t.step('request log', () => served(t));
  t.check(
    'playback did not download again',
    downloads(played, '/short.mp3').length === 0,
    played
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Seeds the cache so `cache-clear-before-configure` can run in the next
// launch.
const seedCache: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  await t.step('prefetch mp3', () =>
    TrackPlayer.prefetch(mediaUrl(t, '/short.mp3'))
  );
  const stats = await t.step('getCacheStats', () =>
    TrackPlayer.getCacheStats()
  );
  t.check('cache holds an item', stats.itemCount >= 1, stats);
};

const clearBeforeConfigure: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('clearCache before configureAudioCache', () =>
    TrackPlayer.clearCache()
  );
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  const stats = await t.step('getCacheStats', () =>
    TrackPlayer.getCacheStats()
  );
  t.check(
    'files from the earlier launch are gone',
    stats.itemCount === 0 && stats.bytesUsed === 0,
    stats
  );
};

// With caching on, a 404 reports an error instead of playing.
const cacheMissingUrl: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  await t.step('add missing.mp3', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/missing.mp3'), title: 'Missing' })
  );
  const failed = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Error,
    20_000
  );
  const playbackError = t.waitForEvent(Event.PlaybackError, undefined, 20_000);
  await t.step('play', () => TrackPlayer.play());
  const [errorState, errorEvent] = await Promise.all([failed, playbackError]);
  t.check(
    'reports an error',
    errorState !== undefined || errorEvent !== undefined,
    {
      errorState,
      errorEvent,
    }
  );
  const played = t
    .events()
    .some(
      (recorded) =>
        recorded.event === Event.PlaybackState &&
        (recorded.payload as { state: State }).state === State.Playing
    );
  t.check('never reports playing', !played);
  await t.step('reset', () => TrackPlayer.reset());
};

// A progressive MP3 plays and is cached once its download completes. A
// second play seeks within the cached file.
const cacheProgressiveThenSeek: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  await t.step('clearCache', () => TrackPlayer.clearCache());
  await t.step('add short.mp3', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/short.mp3'), title: 'Short' })
  );
  await playAndWait(t);
  const stats = await t.step('wait for cache entry', () =>
    waitForCachedItems(t, 1)
  );
  t.check('cached after the download completes', stats.itemCount === 1, stats);
  await t.step('reset', () => TrackPlayer.reset());
  await t.step('clear request log', () => served(t, true));
  await t.step('add short.mp3 again', () =>
    TrackPlayer.add({ url: mediaUrl(t, '/short.mp3'), title: 'Short' })
  );
  await playAndWait(t, 'play again');
  await t.step('seekTo(6)', () => TrackPlayer.seekTo(6));
  await t.wait(1_000);
  const { position } = await t.step('getProgress', () =>
    TrackPlayer.getProgress()
  );
  t.check('seek lands in the cached file', position >= 6, position);
  const requests = await t.step('request log', () => served(t));
  t.check(
    'replay reads the cache',
    downloads(requests, '/short.mp3').length === 0,
    requests
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Starts a slow download. The host kills the app while it runs, then runs
// `cache-partial-resume` in a fresh launch. iOS keeps only complete
// downloads. Android's cache keeps byte ranges and fetches the rest, so
// only the full duration is checked there.
const PARTIAL_URL = '/long.mp3?rate=24000';

const cachePartialStart: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  await t.step('clearCache', () => TrackPlayer.clearCache());
  await t.step('add slow long.mp3', () =>
    TrackPlayer.add({ url: mediaUrl(t, PARTIAL_URL), title: 'Long' })
  );
  await playAndWait(t);
  await t.wait(5_000);
  const stats = await t.step('getCacheStats', () =>
    TrackPlayer.getCacheStats()
  );
  if (t.platform === 'ios') {
    t.check('nothing cached mid-download', stats.itemCount === 0, stats);
  }
  console.log('[scenario] download in progress, kill the app now');
};

const cachePartialResume: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('configureAudioCache', () =>
    TrackPlayer.configureAudioCache(CACHE)
  );
  const stats = await t.step('getCacheStats', () =>
    TrackPlayer.getCacheStats()
  );
  if (t.platform === 'ios') {
    t.check('no truncated entry kept', stats.itemCount === 0, stats);
  }
  await t.step('add slow long.mp3', () =>
    TrackPlayer.add({ url: mediaUrl(t, PARTIAL_URL), title: 'Long' })
  );
  await playAndWait(t);
  const progress = await t.step('getProgress', () => TrackPlayer.getProgress());
  t.check('reports the full duration', progress.duration > 55, progress);
  await t.step('reset', () => TrackPlayer.reset());
};

// With caching on, URLs without an extension or a declared type fall back
// to uncached playback instead of stalling. Android needs a declared type
// for HLS, so `iosOnly` skips it there.
function cacheUndeclared(
  path: (t: ScenarioContext) => string,
  iosOnly = false
): Scenario {
  return async (t) => {
    if (iosOnly && t.platform !== 'ios') {
      t.log('iOS only');
      return;
    }
    await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
    await t.step('configureAudioCache', () =>
      TrackPlayer.configureAudioCache(CACHE)
    );
    await t.step(`add ${path(t)} without type`, () =>
      TrackPlayer.add({ url: mediaUrl(t, path(t)), title: 'Undeclared' })
    );
    await playAndWait(t);
    await t.wait(3_000);
    const progress = await t.step('getProgress', () =>
      TrackPlayer.getProgress()
    );
    t.check('position advances', progress.position > 1, progress);
    await t.step('reset', () => TrackPlayer.reset());
  };
}

// A live stream's position never runs backwards while it plays. The host
// may throttle the network meanwhile.
const livePositionMonotonic: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add live HLS', () =>
    TrackPlayer.add({
      url: mediaUrl(t, `/live/${Date.now()}/index.m3u8`),
      type: TrackType.HLS,
      isLiveStream: true,
      title: 'Live',
    })
  );
  await playAndWait(t);
  console.log('[scenario] sampling live position');
  const samples: number[] = [];
  const deadline = Date.now() + Number(t.params.sampleMs ?? 45_000);
  while (Date.now() < deadline) {
    samples.push(TrackPlayer.getProgress().position);
    await t.wait(250);
  }
  const drops = samples
    .map((position, i) => ({ i, from: samples[i - 1], to: position }))
    .filter(({ from, to }) => from !== undefined && to < from - 0.05);
  t.log('samples', samples);
  t.check('position never decreases', drops.length === 0, drops);
  t.check(
    'position advanced',
    samples[samples.length - 1]! > samples[0]!,
    samples
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Windows-1252 ICY titles arrive with real curly quotes and dashes.
const icyCp1252Title: Scenario = async (t) => {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add icy stream', () =>
    TrackPlayer.add({
      url: mediaUrl(t, '/icy'),
      title: 'Station',
      isLiveStream: true,
    })
  );
  const metadata = t.waitForEvent(
    Event.MetadataTimedReceived,
    (payload) => JSON.stringify(payload).includes('Quoted'),
    20_000
  );
  await playAndWait(t);
  const payload = await metadata;
  const text = JSON.stringify(payload ?? null);
  t.log('timed metadata', payload);
  t.check(
    'title has curly quotes and an en dash',
    text.includes('“Quoted” – It’s live'),
    payload
  );
  await t.step('reset', () => TrackPlayer.reset());
};

export const scenarios: Record<string, Scenario> = {
  'cache-prefetch-live-and-mp3': prefetchLiveAndMp3,
  'cache-prefetch-keeps-token': prefetchKeepsToken,
  'cache-seed': seedCache,
  'cache-clear-before-configure': clearBeforeConfigure,
  'cache-missing-url': cacheMissingUrl,
  'cache-progressive-then-seek': cacheProgressiveThenSeek,
  'cache-partial-start': cachePartialStart,
  'cache-partial-resume': cachePartialResume,
  'cache-extensionless-hls': cacheUndeclared(
    () => `/live-noext/${Date.now()}`,
    true
  ),
  'cache-extensionless-icy': cacheUndeclared(() => '/icy'),
  'cross-live-position-monotonic': livePositionMonotonic,
  'cross-icy-cp1252-title': icyCp1252Title,
};
