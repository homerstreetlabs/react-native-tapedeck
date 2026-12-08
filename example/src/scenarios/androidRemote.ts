import { TurboModuleRegistry } from 'react-native';
import TrackPlayer, {
  Capability,
  Event,
  State,
} from '@anojht/react-native-audio-player';

// @ts-expect-error – sure we can import this
import localArtwork from '../assets/resources/artwork.jpg';
// @ts-expect-error – sure we can import this
import localTrack from '../assets/resources/pure.m4a';
import type { Scenario } from './types';

type ScenarioContext = Parameters<Scenario>[0];

// The host watches logcat for `[androidRemote] <action> <arg>` lines and
// performs the action: `press <key>` runs
// `adb shell cmd media_session dispatch <key>`, `probe <command>` drives the
// controller probe app, and `dump <label>` records `dumpsys` output.
const LOG_TAG = '[androidRemote]';

const host = (action: string) => console.log(`${LOG_TAG} ${action}`);
const probe = (spec: object) => host(`probe ${JSON.stringify(spec)}`);

interface NativeRemote {
  setHandledRemoteEvents(eventNames: string[]): void;
}

// Tells native which remote events JS handles, bypassing the JS listener
// count, so a scenario can stand in for an app with no remote listeners.
const nativeModule = () =>
  TurboModuleRegistry.get('TrackPlayer') as unknown as NativeRemote;

const track = (title: string, extra: object = {}) => ({
  url: localTrack,
  title,
  artist: 'Test Artist',
  album: 'Test Album',
  duration: 28,
  ...extra,
});

async function startPlaying(t: ScenarioContext, titles: string[]) {
  await t.step('add', () => TrackPlayer.add(titles.map((x) => track(x))));
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (e) => e.state === State.Playing,
    10_000
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('playing', (await playing) !== undefined);
}

async function until(
  t: ScenarioContext,
  condition: () => Promise<boolean> | boolean,
  timeoutMs: number
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await t.wait(250);
  }
  return condition();
}

const stateIs = (state: State) => async () =>
  (await TrackPlayer.getPlaybackState()).state === state;

const remoteEventsSince = (t: ScenarioContext, index: number) =>
  t
    .events()
    .slice(index)
    .map((e): string => e.event)
    .filter((e) => e.startsWith('remote-'));

/**
 * Asks the host to send a command, waits for its effect and checks which
 * remote events JS saw meanwhile.
 */
async function sendAndCheck(
  t: ScenarioContext,
  action: string,
  effect: () => Promise<boolean> | boolean,
  expectedEvents: string[],
  timeoutMs = 10_000
) {
  const mark = t.events().length;
  host(action);
  const happened = await until(t, effect, timeoutMs);
  await t.wait(500);
  const seen = remoteEventsSince(t, mark);
  t.check(`${action}: took effect`, happened, {
    state: (await TrackPlayer.getPlaybackState()).state,
    index: TrackPlayer.getActiveTrackIndex(),
    position: TrackPlayer.getProgress().position,
  });
  t.check(
    `${action}: JS saw ${expectedEvents.join(', ') || 'no remote event'}`,
    JSON.stringify(seen) === JSON.stringify(expectedEvents),
    seen
  );
}

// Item: a command whose remote event JS does not handle is carried out
// natively; one JS handles only reaches JS. `via` picks the path: media
// keys (`press`) or transport controls from the controller probe (`probe`).
const remoteDefaults: Scenario = async (t) => {
  const via = t.params.via === 'probe' ? 'probe' : 'press';
  const send = (key: string) => {
    if (via === 'press') return `press ${key}`;
    // Cars send next, previous and the jumps as the custom buttons the
    // player publishes, and play, pause and stop as transport controls.
    const probeCommand: Record<string, string> = {
      'pause': 'pause',
      'play': 'play',
      'next': 'custom NEXT',
      'previous': 'custom PREVIOUS',
      'fast-forward': 'custom JUMP_FORWARD',
      'rewind': 'custom JUMP_BACKWARD',
      'stop': 'stop',
    };
    return `probe ${probeCommand[key]}`;
  };
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  if (via === 'probe') {
    // The probe reaches the session through the browser service, which
    // only accepts a connection while a browse root is set.
    await t.step('setBrowseTree', () =>
      TrackPlayer.setBrowseTree('root', async () => [])
    );
  }
  await t.step('updateOptions', () =>
    TrackPlayer.updateOptions({
      forwardJumpInterval: 10,
      backwardJumpInterval: 5,
      capabilities: [
        Capability.Play,
        Capability.Pause,
        Capability.Stop,
        Capability.SkipToNext,
        Capability.SkipToPrevious,
        Capability.SeekTo,
        Capability.JumpForward,
        Capability.JumpBackward,
      ],
    })
  );
  await startPlaying(t, ['A', 'B', 'C']);
  await t.wait(1500);
  await t.step('JS handles no remote event', () =>
    nativeModule().setHandledRemoteEvents([])
  );

  await sendAndCheck(t, send('pause'), stateIs(State.Paused), []);
  await sendAndCheck(t, send('play'), stateIs(State.Playing), []);
  await sendAndCheck(
    t,
    send('next'),
    () => TrackPlayer.getActiveTrackIndex() === 1,
    []
  );
  await sendAndCheck(
    t,
    send('previous'),
    () => TrackPlayer.getActiveTrackIndex() === 0,
    []
  );
  await t.wait(1000);
  const before = TrackPlayer.getProgress().position;
  await sendAndCheck(
    t,
    send('fast-forward'),
    () => TrackPlayer.getProgress().position >= before + 9,
    []
  );
  const afterForward = TrackPlayer.getProgress().position;
  await sendAndCheck(
    t,
    send('rewind'),
    () => TrackPlayer.getProgress().position <= afterForward - 3,
    []
  );
  if (via === 'press') {
    await sendAndCheck(t, 'press play-pause', stateIs(State.Paused), []);
    await sendAndCheck(t, 'press play-pause', stateIs(State.Playing), []);
  }
  await sendAndCheck(t, send('stop'), stateIs(State.Stopped), []);

  // With a handler the command only reaches JS. The example's playback
  // service has no RemoteStop listener, so the player keeps playing.
  await t.step('play again', () => TrackPlayer.play());
  await until(t, stateIs(State.Playing), 10_000);
  await t.step('JS handles remote-stop', () =>
    nativeModule().setHandledRemoteEvents(['remote-stop'])
  );
  const mark = t.events().length;
  host(send('stop'));
  await until(
    t,
    () => remoteEventsSince(t, mark).includes('remote-stop'),
    10_000
  );
  await t.wait(1500);
  t.check(
    'stop with a JS handler: JS saw remote-stop',
    remoteEventsSince(t, mark).includes('remote-stop'),
    remoteEventsSince(t, mark)
  );
  t.check(
    'stop with a JS handler: still playing',
    await stateIs(State.Playing)(),
    (await TrackPlayer.getPlaybackState()).state
  );

  // The example's RemoteNext listener skips once. A native skip on top of
  // it would land on index 2.
  await t.step('JS handles remote-next', () =>
    nativeModule().setHandledRemoteEvents(['remote-next'])
  );
  const startIndex = TrackPlayer.getActiveTrackIndex() ?? 0;
  const nextMark = t.events().length;
  host(send('next'));
  await until(
    t,
    () => remoteEventsSince(t, nextMark).includes('remote-next'),
    10_000
  );
  await t.wait(1500);
  t.check(
    'next with a JS handler: skipped exactly once',
    TrackPlayer.getActiveTrackIndex() === startIndex + 1,
    { startIndex, now: TrackPlayer.getActiveTrackIndex() }
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Item: remove() with a repeated index removes each track once.
const removeRepeatedIndex: Scenario = async (t) => {
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  await t.step('setQueue A B C', () =>
    TrackPlayer.setQueue([track('A'), track('B'), track('C')])
  );
  await t.step('remove([1, 1])', () => TrackPlayer.remove([1, 1]));
  const titles = TrackPlayer.getQueue().map((item) => item.title);
  t.check('queue is A, C', titles.join() === 'A,C', titles);

  await t.step('setQueue A', () => TrackPlayer.setQueue([track('A')]));
  const result = await TrackPlayer.remove([0, 0]).then(
    () => 'resolved',
    (error: { code?: string }) => `rejected:${error?.code}`
  );
  t.check('remove([0, 0]) resolves', result === 'resolved', result);
  t.check(
    'queue mirror is empty',
    TrackPlayer.getQueue().length === 0,
    TrackPlayer.getQueue().map((item) => item.title)
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Item: load() on a non-empty queue replaces the active track in the
// queue that getQueue, getActiveTrack and the event report. L has its own
// URL so a stale entry that only took L's title still fails.
const loadReplacesActive: Scenario = async (t) => {
  const otherUrl = String(t.params.otherUrl);
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  await t.step('setQueue A B', () =>
    TrackPlayer.setQueue([track('A'), track('B')])
  );
  await t.wait(1000);
  const mark = t.events().length;
  await t.step('load L', () =>
    TrackPlayer.load({ ...track('L'), url: otherUrl })
  );
  await t.wait(2000);
  const describe = (item?: { title?: string; url?: unknown }) =>
    item
      ? `${item.title}@${item.url === otherUrl ? 'L-url' : 'other-url'}`
      : '';
  const queue = TrackPlayer.getQueue().map(describe);
  t.check('getQueue is L, B', queue.join() === 'L@L-url,B@other-url', queue);
  const active = describe((await TrackPlayer.getActiveTrack()) ?? undefined);
  t.check('getActiveTrack is L', active === 'L@L-url', active);
  const events = t
    .events()
    .slice(mark)
    .filter((e) => e.event === Event.PlaybackActiveTrackChanged)
    .map((e) => describe((e.payload as { track?: object }).track));
  t.check(
    'every active-track event names L',
    events.length > 0 && events.every((e) => e === 'L@L-url'),
    events
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Item: a partial metadata update keeps the fields it does not name, and a
// track without artwork publishes no artwork URI. The host reads `dumpsys
// media_session` at each `dump` line and the probe logs the session's
// metadata keys.
const partialMetadata: Scenario = async (t) => {
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  // The probe reaches the session through the browser service, which only
  // accepts a connection while a browse root is set.
  await t.step('setBrowseTree', () =>
    TrackPlayer.setBrowseTree('root', async () => [])
  );
  const ready = t.waitForEvent(
    Event.PlaybackState,
    (e) => e.state === State.Ready || e.state === State.Playing,
    8000
  );
  await t.step('add', () =>
    TrackPlayer.add([track('Full', { artwork: localArtwork }), track('NoArt')])
  );
  await ready;
  await t.wait(2000);
  host('dump before');
  await t.wait(2000);
  await t.step('updateMetadataForTrack(0, { title })', () =>
    TrackPlayer.updateMetadataForTrack(0, { title: 'Renamed' })
  );
  await t.wait(2000);
  host('dump after-update');
  await t.wait(2000);
  const queued = TrackPlayer.getQueue()[0];
  t.check(
    'queue keeps artist and album',
    queued?.artist === 'Test Artist' && queued?.album === 'Test Album',
    queued
  );
  await t.step('skip to the track without artwork', () => TrackPlayer.skip(1));
  await t.step('updateMetadataForTrack(1, { title })', () =>
    TrackPlayer.updateMetadataForTrack(1, { title: 'NoArt renamed' })
  );
  await t.wait(2000);
  host('dump no-artwork');
  await t.wait(1000);
  probe({ cmd: 'metadata' });
  await t.wait(3000);
};

// Item: the stream title merge keeps the artwork and album of the queued
// track. Needs `liveUrl` (the media server's /icy stream).
const icyMergeKeepsFields: Scenario = async (t) => {
  const url = String(t.params.liveUrl ?? '');
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  await t.step('add', () =>
    TrackPlayer.add({
      url,
      title: 'Live',
      artist: 'Station',
      album: 'Station Album',
      artwork: localArtwork,
      isLiveStream: true,
    })
  );
  const merged = t.waitForEvent(Event.MediaMetadataChanged, undefined, 30_000);
  await t.step('play', () => TrackPlayer.play());
  const payload = await merged;
  t.check('stream title merged', payload !== undefined, payload);
  await t.wait(2000);
  host('dump icy');
  await t.wait(2000);
  await t.step('reset', () => TrackPlayer.reset());
};

// Item: while an async listener is pending native holds a wake lock, for
// at most 5 s. The host samples `dumpsys power` after each `dump` line.
const listenerPending: Scenario = async (t) => {
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  const pending: { release?: () => void } = {};
  const sub = TrackPlayer.addEventListener(Event.PlaybackQueueEnded, () => {
    return new Promise<void>((resolve) => {
      pending.release = resolve;
    });
  });
  const settle = () => {
    const release = pending.release;
    pending.release = undefined;
    release?.();
  };
  host('dump power-idle');
  await t.wait(1500);
  await t.step('add a 3 s clip and play', async () => {
    await TrackPlayer.add({ url: String(t.params.shortUrl), title: 'Short' });
    await TrackPlayer.play();
  });
  await until(t, () => pending.release !== undefined, 15_000);
  t.check('listener is pending', pending.release !== undefined);
  host('dump power-pending');
  await t.wait(2000);
  settle();
  await t.wait(500);
  host('dump power-settled');
  await t.wait(1500);

  // A listener that never settles: the lock goes after 5 s.
  await t.step('play again', async () => {
    await TrackPlayer.skip(0);
    await TrackPlayer.play();
  });
  await until(t, () => pending.release !== undefined, 15_000);
  host('dump power-stuck-1s');
  await t.wait(5500);
  host('dump power-stuck-6s');
  await t.wait(1500);
  sub.remove();
  settle();
  await t.step('reset', () => TrackPlayer.reset());
};

// Item: clearCache() deletes a custom cache directory configured in an
// earlier launch. Phase 1 fills the cache, phase 2 runs after a relaunch
// and only calls clearCache(). The host lists the directory.
const clearCacheEarlierDirectory: Scenario = async (t) => {
  const directory = String(t.params.directory);
  if (t.params.phase !== 2) {
    await t.step('configureAudioCache', () =>
      TrackPlayer.configureAudioCache({ maxBytes: 50 * 1024 * 1024, directory })
    );
    await t.step('prefetch', () => TrackPlayer.prefetch(String(t.params.url)));
    const stats = await t.step('stats', () => TrackPlayer.getCacheStats());
    t.check('cache holds bytes', stats.bytesUsed > 0, stats);
    host('dump cache-dir');
    await t.wait(2000);
    return;
  }
  await t.step('clearCache', () => TrackPlayer.clearCache());
  host('dump cache-dir');
  await t.wait(2000);
};

const autoTree = (parentId: string) => {
  switch (parentId) {
    case 'auto-root':
      return [
        {
          id: 'folder-grid',
          title: 'Grid folder',
          browsable: true,
          playable: false,
          childrenStyle: { playable: 'grid' as const },
        },
        {
          id: 'folder-plain',
          title: 'Plain folder',
          browsable: true,
          playable: false,
        },
        {
          id: 'track-007',
          title: 'Bond',
          browsable: false,
          playable: true,
          extras: {
            code: '007',
            count: 7,
            ratio: 0.5,
            ok: true,
            nested: { a: 'x' },
            list: [1, '2'],
          },
        },
      ];
    case 'folder-grid':
      return [
        {
          id: 'grid-1',
          title: 'Grid track',
          browsable: false,
          playable: true,
          extras: { from: 'folder-grid' },
        },
      ];
    default:
      if (parentId.startsWith('search:')) {
        return [
          {
            id: 'search-hit',
            title: 'Search hit',
            browsable: false,
            playable: true,
            extras: { from: 'search' },
          },
        ];
      }
      return [];
  }
};

function nextEvent<E extends Event>(
  t: ScenarioContext,
  event: E,
  action: () => void,
  timeoutMs = 10_000
) {
  const waiting = t.waitForEvent(event, undefined, timeoutMs);
  action();
  return waiting;
}

// Items: Android Auto list/grid styles, publishCount, and taps (play from
// id with extras, voice search, queue items). The host logs what the
// probe sees under the Probe tag.
const autoBrowse: Scenario = async (t) => {
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  await t.step('setQueue A B C', () =>
    TrackPlayer.setQueue([track('A'), track('B'), track('C')])
  );
  await t.step('clearBrowseTree', () => TrackPlayer.clearBrowseTree());
  const resolver = async (parentId: string) => autoTree(parentId);
  await t.step('setBrowseTree with a grid root', () =>
    TrackPlayer.setBrowseTree('auto-root', resolver, {
      childrenStyle: { playable: 'grid' },
    })
  );
  const first = await TrackPlayer.getBrowseTreeInfo();
  t.check('publishCount starts at 1', first.publishCount === 1, first);
  await t.step('setBrowseTree again', () =>
    TrackPlayer.setBrowseTree('auto-root', resolver, {
      childrenStyle: { playable: 'grid' },
    })
  );
  const second = await TrackPlayer.getBrowseTreeInfo();
  t.check(
    'publishCount counts the same root',
    second.publishCount === 2,
    second
  );

  probe({ cmd: 'root' });
  await t.wait(2500);
  probe({ cmd: 'browse', arg: 'auto-root' });
  await t.wait(3000);
  probe({ cmd: 'browse', arg: 'folder-grid' });
  await t.wait(3000);

  const playId = await nextEvent(t, Event.RemotePlayId, () =>
    probe({
      cmd: 'playFromMediaId',
      arg: 'track-007',
      extras: { 'android.media.extra.X': 'car' },
    })
  );
  t.check(
    'tap sends remote-play-id with the item extras',
    playId?.id === 'track-007' &&
      playId.extras?.code === '007' &&
      playId.extras?.count === 7 &&
      playId.extras?.ratio === 0.5 &&
      playId.extras?.ok === true &&
      JSON.stringify(playId.extras?.nested) === '{"a":"x"}' &&
      JSON.stringify(playId.extras?.list) === '[1,"2"]',
    playId
  );

  const search = await nextEvent(t, Event.RemotePlaySearch, () =>
    probe({
      cmd: 'playFromSearch',
      arg: 'bond theme',
      extras: {
        'android.intent.extra.focus': 'vnd.android.cursor.item/artist',
        'android.intent.extra.artist': 'Shirley',
      },
    })
  );
  t.check(
    'voice search sends remote-play-search',
    search?.query === 'bond theme' &&
      search?.focus === 'artist' &&
      search?.artist === 'Shirley',
    search
  );

  const anyQuery = await nextEvent(t, Event.RemotePlaySearch, () =>
    probe({ cmd: 'playFromSearch', arg: '' })
  );
  t.check(
    'an empty voice search is sent too',
    anyQuery?.query === '',
    anyQuery
  );

  // The scenario runner listens to every event, so JS handles remote-skip.
  await t.step('skip to 0', () => TrackPlayer.skip(0));
  await t.wait(500);
  const skip = await nextEvent(t, Event.RemoteSkip, () =>
    probe({ cmd: 'skipToQueueItem', arg: '2' })
  );
  await t.wait(1000);
  t.check('queue tap sends remote-skip', skip?.index === 2, skip);
  t.check(
    'with a remote-skip listener the player does not skip',
    TrackPlayer.getActiveTrackIndex() === 0,
    TrackPlayer.getActiveTrackIndex()
  );

  await t.step('JS handles no remote event', () =>
    nativeModule().setHandledRemoteEvents([])
  );
  const mark = t.events().length;
  probe({ cmd: 'skipToQueueItem', arg: '1' });
  const skipped = await until(
    t,
    () => TrackPlayer.getActiveTrackIndex() === 1,
    10_000
  );
  t.check(
    'without a listener a queue tap skips',
    skipped,
    TrackPlayer.getActiveTrackIndex()
  );
  t.check(
    'without a listener no remote-skip is sent',
    !remoteEventsSince(t, mark).includes('remote-skip'),
    remoteEventsSince(t, mark)
  );
  await t.step('reset', () => TrackPlayer.reset());
};

// Item: after a process kill, a tap is answered with the extras from the
// snapshot. Run after android-auto-browse, in a fresh process.
const autoTapAfterKill: Scenario = async (t) => {
  // Creates the media session the browser service hands to the probe. No
  // browse tree is set in this process.
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  const playId = await nextEvent(
    t,
    Event.RemotePlayId,
    () => probe({ cmd: 'playFromMediaId', arg: 'track-007' }),
    20_000
  );
  t.check(
    'tap after a process kill carries the snapshot extras',
    playId?.id === 'track-007' && playId.extras?.code === '007',
    playId
  );
  const info = await TrackPlayer.getBrowseTreeInfo();
  t.check(
    'publishCount survives the process',
    info.rootId === 'auto-root' && info.publishCount === 2,
    info
  );
  probe({ cmd: 'browse', arg: 'auto-root' });
  await t.wait(3000);
};

const queueTitles = () =>
  TrackPlayer.getQueue()
    .map((item) => item.title)
    .join();

/** Waits for the probe to act, then checks JS saw exactly `expected`. */
async function probeAndCheck(
  t: ScenarioContext,
  name: string,
  spec: object,
  expected: string[],
  waitMs = 4000
) {
  const mark = t.events().length;
  probe(spec);
  await t.wait(waitMs);
  const seen = remoteEventsSince(t, mark);
  t.check(
    `${name}: JS saw ${expected.join(', ') || 'no remote event'}`,
    JSON.stringify(seen) === JSON.stringify(expected),
    seen
  );
  return t.events().slice(mark);
}

async function pauseNow(t: ScenarioContext) {
  await t.step('pause', () => TrackPlayer.pause());
  await until(t, async () => !(await stateIs(State.Playing)()), 5000);
}

// Items: a prepare-from request (id or search) sends no event and leaves
// the player alone; a play-from request sends its event once and no
// remote-play; a play within 5 s of a prepare sends the prepared request;
// without a listener a play-from request does nothing. The scenario's
// handlers start playback, as an app's would. The session drops a play
// from an untrusted controller, so the probe must be an enabled
// notification listener:
// `adb shell cmd notification allow_listener com.anojht.probe/com.anojht.probe.Probe`.
const autoPrepare: Scenario = async (t) => {
  await t.step('setup', () => TrackPlayer.setupPlayer({}));
  await t.step('setBrowseTree', () =>
    TrackPlayer.setBrowseTree('auto-root', async (parentId: string) =>
      autoTree(parentId)
    )
  );
  const playIfQueued = () => {
    if (TrackPlayer.getQueue().length > 0) TrackPlayer.play();
  };
  const subs = [
    TrackPlayer.addEventListener(Event.RemotePlayId, playIfQueued),
    TrackPlayer.addEventListener(Event.RemotePlaySearch, playIfQueued),
  ];
  await t.step('setQueue A B C', () =>
    TrackPlayer.setQueue([track('A'), track('B'), track('C')])
  );
  await t.wait(1500);
  probe({ cmd: 'browse', arg: 'auto-root' });
  await t.wait(3000);

  const untouched = async (name: string) => {
    const state = (await TrackPlayer.getPlaybackState()).state;
    t.check(`${name}: no audio started`, state !== State.Playing, state);
    t.check(
      `${name}: queue and active track unchanged`,
      queueTitles() === 'A,B,C' && TrackPlayer.getActiveTrackIndex() === 0,
      { queue: queueTitles(), index: TrackPlayer.getActiveTrackIndex() }
    );
  };

  await probeAndCheck(
    t,
    'prepare from id',
    {
      cmd: 'prepareFromMediaId',
      arg: 'track-007',
      extras: { 'android.media.extra.X': 'car' },
    },
    []
  );
  await untouched('prepare from id');
  await probeAndCheck(
    t,
    'prepare from search',
    { cmd: 'prepareFromSearch', arg: 'bond theme' },
    []
  );
  await untouched('prepare from search');

  const byId = await probeAndCheck(
    t,
    'play from id',
    {
      cmd: 'playFromMediaId',
      arg: 'track-007',
      extras: { 'android.media.extra.X': 'car' },
    },
    ['remote-play-id']
  );
  const idPayload = byId.find((e) => e.event === Event.RemotePlayId)
    ?.payload as { id?: string; extras?: { code?: unknown } } | undefined;
  t.check(
    'play from id: payload has the id and the item extras',
    idPayload?.id === 'track-007' && idPayload.extras?.code === '007',
    idPayload
  );
  t.check(
    'play from id: the handler started playback',
    await until(t, stateIs(State.Playing), 5000)
  );
  await pauseNow(t);

  const bySearch = await probeAndCheck(
    t,
    'play from search',
    {
      cmd: 'playFromSearch',
      arg: 'bond theme',
      extras: {
        'android.intent.extra.focus': 'vnd.android.cursor.item/artist',
        'android.intent.extra.artist': 'Shirley',
      },
    },
    ['remote-play-search']
  );
  const searchPayload = bySearch.find((e) => e.event === Event.RemotePlaySearch)
    ?.payload as
    | { query?: string; focus?: string; artist?: string }
    | undefined;
  t.check(
    'play from search: payload has the query, focus and artist',
    searchPayload?.query === 'bond theme' &&
      searchPayload.focus === 'artist' &&
      searchPayload.artist === 'Shirley',
    searchPayload
  );
  await pauseNow(t);

  // A play soon after a prepare carries out the prepared request. Each
  // probe launch stops the previous one, so the play waits for the prepare.
  const mark = t.events().length;
  probe({ cmd: 'prepareFromMediaId', arg: 'grid-1' });
  await t.wait(2000);
  probe({ cmd: 'play' });
  await t.wait(4000);
  const afterPrepare = t.events().slice(mark);
  t.check(
    'prepare then play: JS saw remote-play-id only',
    JSON.stringify(remoteEventsSince(t, mark)) === '["remote-play-id"]',
    remoteEventsSince(t, mark)
  );
  t.check(
    'prepare then play: the prepared id',
    (
      afterPrepare.find((e) => e.event === Event.RemotePlayId)?.payload as
        | { id?: string }
        | undefined
    )?.id === 'grid-1',
    afterPrepare.find((e) => e.event === Event.RemotePlayId)?.payload
  );
  await pauseNow(t);

  // After the wait a play is a plain play again.
  probe({ cmd: 'prepareFromSearch', arg: 'late' });
  await t.wait(7000);
  await probeAndCheck(t, 'play long after a prepare', { cmd: 'play' }, [
    'remote-play',
  ]);
  await pauseNow(t);

  // Without a listener nothing happens, and a prepare does not hold back
  // the next play.
  await t.step('JS handles no remote event', () =>
    nativeModule().setHandledRemoteEvents([])
  );
  await probeAndCheck(
    t,
    'play from id without a listener',
    { cmd: 'playFromMediaId', arg: 'track-007' },
    []
  );
  await untouched('play from id without a listener');
  probe({ cmd: 'prepareFromMediaId', arg: 'track-007' });
  await t.wait(2000);
  await probeAndCheck(
    t,
    'play after a prepare without a listener',
    { cmd: 'play' },
    []
  );
  t.check(
    'play after a prepare without a listener: the player plays',
    await until(t, stateIs(State.Playing), 5000)
  );
  await pauseNow(t);

  // With an empty queue the session neither prepares nor ends the player.
  await t.step('JS handles the play requests', () =>
    nativeModule().setHandledRemoteEvents([
      'remote-play-id',
      'remote-play-search',
      'remote-play',
      'remote-pause',
    ])
  );
  await t.step('reset', () => TrackPlayer.reset());
  await t.wait(1000);
  const resetState = (await TrackPlayer.getPlaybackState()).state;
  const emptyMark = t.events().length;
  await probeAndCheck(
    t,
    'prepare from id, empty queue',
    { cmd: 'prepareFromMediaId', arg: 'track-007' },
    [],
    2500
  );
  const emptyState = (await TrackPlayer.getPlaybackState()).state;
  t.check(
    'prepare from id, empty queue: the player state is unchanged',
    emptyState === resetState && emptyState !== State.Ended,
    { resetState, emptyState }
  );
  await probeAndCheck(t, 'play after a prepare, empty queue', { cmd: 'play' }, [
    'remote-play-id',
  ]);
  await probeAndCheck(
    t,
    'play from search, empty queue',
    { cmd: 'playFromSearch', arg: 'jazz' },
    ['remote-play-search']
  );
  const emptyEvents = t
    .events()
    .slice(emptyMark)
    .map((e) => e.event as string);
  t.check(
    'empty queue: no queue-ended or resume event',
    !emptyEvents.includes(Event.PlaybackQueueEnded) &&
      !emptyEvents.includes('android-playback-resume'),
    emptyEvents
  );
  subs.forEach((sub) => sub.remove());
};

export const scenarios: Record<string, Scenario> = {
  'android-auto-browse': autoBrowse,
  'android-auto-tap-after-kill': autoTapAfterKill,
  'android-auto-prepare': autoPrepare,
  'android-remote-defaults': remoteDefaults,
  'android-remove-repeated-index': removeRepeatedIndex,
  'android-load-replaces-active': loadReplacesActive,
  'android-partial-metadata': partialMetadata,
  'android-icy-merge-keeps-fields': icyMergeKeepsFields,
  'android-listener-pending': listenerPending,
  'android-clear-cache-earlier-directory': clearCacheEarlierDirectory,
};
