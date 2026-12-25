import { Image } from 'react-native';
import TrackPlayer, {
  Event,
  RepeatMode,
  State,
  type Track,
} from 'react-native-tapedeck';

// @ts-expect-error – sure we can import this
import pure from '../assets/resources/pure.m4a';
import type { Scenario, ScenarioContext } from './types';

// setQueue() passes a bundled asset id through unresolved, so resolve it here.
const pureUrl = () => Image.resolveAssetSource(pure).uri;

const track = (title: string, url: string = pureUrl()): Track => ({
  url,
  title,
  artist: 'iOS player scenario',
});

const payloadsSince = (t: ScenarioContext, mark: number, event: Event) =>
  t
    .events()
    .slice(mark)
    .filter((recorded) => recorded.event === event)
    .map((recorded) => recorded.payload as Record<string, unknown>);

const playingSince = (t: ScenarioContext, mark: number) =>
  payloadsSince(t, mark, Event.PlaybackState).some(
    (payload) => payload.state === State.Playing
  );

const setup = (t: ScenarioContext) =>
  t.step('setupPlayer', () => TrackPlayer.setupPlayer());

const actThenState = async (
  t: ScenarioContext,
  name: string,
  action: () => Promise<unknown>,
  state: State,
  timeoutMs = 15_000
) => {
  const reached = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === state,
    timeoutMs
  );
  await t.step(name, action);
  await t.step(`wait for ${state}`, async () => {
    if ((await reached) === undefined) {
      throw new Error(`no ${state} within ${timeoutMs} ms`);
    }
  });
};

const pausedOneItemRepeatSkip =
  (label: string, skip: () => Promise<void>): Scenario =>
  async (t) => {
    await setup(t);
    await t.step('setQueue one item', () =>
      TrackPlayer.setQueue([track('l1')])
    );
    await t.step('repeat queue', () =>
      TrackPlayer.setRepeatMode(RepeatMode.Queue)
    );
    await actThenState(t, 'play', () => TrackPlayer.play(), State.Playing);
    await t.wait(3_000);
    await actThenState(t, 'pause', () => TrackPlayer.pause(), State.Paused);
    const mark = t.events().length;
    await t.step(label, skip);
    await t.wait(2_000);
    t.check('playWhenReady stays false', !TrackPlayer.getPlayWhenReady());
    t.check(
      'no playing state after the skip',
      !playingSince(t, mark),
      payloadsSince(t, mark, Event.PlaybackState)
    );
    const progress = TrackPlayer.getProgress();
    t.check('position restarts near 0', progress.position < 1, progress);
  };

const resetStopThen =
  (label: string, request: () => Promise<void>): Scenario =>
  async (t) => {
    await setup(t);
    await t.step('setQueue', () => TrackPlayer.setQueue([track('n6-ghost')]));
    await actThenState(t, 'play', () => TrackPlayer.play(), State.Playing);
    await t.step('reset', () => TrackPlayer.reset());
    await t.step('stop', () => TrackPlayer.stop());
    const mark = t.events().length;
    await t.step(label, request);
    await t.wait(3_000);
    const { state } = await TrackPlayer.getPlaybackState();
    const progress = TrackPlayer.getProgress();
    t.check(
      'no playing state with an empty queue',
      !playingSince(t, mark),
      payloadsSince(t, mark, Event.PlaybackState)
    );
    t.check(
      'no item loaded with an empty queue',
      progress.duration === 0 &&
        ![State.Ready, State.Loading, State.Buffering, State.Playing].includes(
          state
        ),
      { state, progress }
    );
    t.check('queue is empty', TrackPlayer.getQueue().length === 0);
  };

// params: { urls: [first, second] }, short clips served over HTTP so the
// cache and the preloader take them.
const swapAdvancesAtEnd =
  (prepare: (t: ScenarioContext) => Promise<void>): Scenario =>
  async (t) => {
    const [first, second] = t.params.urls as [string, string];
    await setup(t);
    await t.step('setQueue', () =>
      TrackPlayer.setQueue([track('sf1-a', first), track('sf1-b', second)])
    );
    await prepare(t);
    const advanced = t.waitForEvent(
      Event.PlaybackActiveTrackChanged,
      (payload) => payload.index === 1,
      20_000
    );
    const ended = t.waitForEvent(Event.PlaybackQueueEnded, undefined, 40_000);
    await t.step('play', () => TrackPlayer.play());
    t.check(
      'queue advances to the second track',
      (await advanced) !== undefined
    );
    await t.wait(2_000);
    t.log('second track 2 s after the advance', {
      progress: TrackPlayer.getProgress(),
      state: (await TrackPlayer.getPlaybackState()).state,
    });
    t.check('queue ends after the second track', (await ended) !== undefined);
  };

export const scenarios: Record<string, Scenario> = {
  'ios-n8-getqueue-after-unawaited-setqueue': async (t) => {
    await setup(t);
    const iterations = Number(t.params.iterations ?? 300);
    const pending: Promise<void>[] = [];
    const mismatches: unknown[] = [];
    let slowestMs = 0;
    for (let i = 0; i < iterations; i++) {
      const size = (i % 4) + 1;
      const queue = Array.from({ length: size }, (_, k) =>
        track(`n8-${i}-${k}`)
      );
      pending.push(TrackPlayer.setQueue(queue));
      const startedAt = performance.now();
      const read = TrackPlayer.getQueue();
      const index = TrackPlayer.getActiveTrackIndex();
      slowestMs = Math.max(slowestMs, performance.now() - startedAt);
      if (
        read.length !== size ||
        read[0]?.title !== queue[0]?.title ||
        index !== 0
      ) {
        mismatches.push({
          i,
          size,
          read: read.length,
          first: read[0]?.title,
          index,
        });
      }
    }
    await t.step('await every setQueue', () => Promise.all(pending));
    t.log('slowest getQueue and getActiveTrackIndex pair (ms)', slowestMs);
    t.check(
      'each getQueue reads the queue its setQueue set',
      mismatches.length === 0,
      { count: mismatches.length, first: mismatches.slice(0, 5) }
    );
  },

  // params: { urls: [first, second], iterations }. From a playing or ready
  // item, two skips back to back and then a poll of every sync getter. A
  // wedged TrackPlayer queue freezes the JS thread inside the poll, so no
  // result arrives.
  'ios-n8-skip-while-loading-getters-respond': async (t) => {
    const [first, second] = t.params.urls as [string, string];
    const iterations = Number(t.params.iterations ?? 120);
    await setup(t);
    const queue = Array.from({ length: 20 }, (_, i) => {
      const url = i % 2 === 0 ? first : second;
      return track(
        `n8-skip-${i}`,
        `${url}${url.includes('?') ? '&' : '?'}item=${i}`
      );
    });
    await t.step('setQueue', () => TrackPlayer.setQueue(queue));
    await t.step('repeat queue', () =>
      TrackPlayer.setRepeatMode(RepeatMode.Queue)
    );
    await actThenState(t, 'play', () => TrackPlayer.play(), State.Playing);
    const pending: Promise<void>[] = [];
    let slowestMs = 0;
    for (let i = 0; i < iterations; i++) {
      pending.push(TrackPlayer.skipToNext(), TrackPlayer.skipToNext());
      const startedAt = performance.now();
      TrackPlayer.getQueue();
      TrackPlayer.getActiveTrackIndex();
      TrackPlayer.getPlayWhenReady();
      TrackPlayer.getProgress();
      TrackPlayer.isPlaying();
      slowestMs = Math.max(slowestMs, performance.now() - startedAt);
      await t.wait(i % 5 === 4 ? 400 : 60);
    }
    await t.step('await every skip', () => Promise.all(pending));
    t.log('slowest poll of the five sync getters (ms)', slowestMs);
    t.check('every getter poll returned within 1 s', slowestMs < 1_000, {
      slowestMs,
    });
  },

  // Plays, then resets at a varying point in the load, so a state callback
  // queued before reset() can still be pending when it runs. After reset()
  // resolves, the position stays 0 for 1 s, no playing or ready state
  // follows the reset's stopped or none, and the last state is none.
  'ios-n8-reset-leaves-no-late-playing-state': async (t) => {
    const iterations = Number(t.params.iterations ?? 20);
    await setup(t);
    const late: unknown[] = [];
    const notNone: unknown[] = [];
    const moved: unknown[] = [];
    for (let i = 0; i < iterations; i++) {
      await t.step(`setQueue ${i}`, () =>
        TrackPlayer.setQueue([track(`reset-${i}`)])
      );
      await t.step(`play ${i}`, () => TrackPlayer.play());
      await t.wait((i % 5) * 100);
      const mark = t.events().length;
      await t.step(`reset ${i}`, () => TrackPlayer.reset());
      const positionAtReset = TrackPlayer.getProgress().position;
      await t.wait(1_000);
      const positionAfter = TrackPlayer.getProgress().position;
      if (positionAtReset !== 0 || positionAfter !== 0) {
        moved.push({ i, positionAtReset, positionAfter });
      }
      const states = payloadsSince(t, mark, Event.PlaybackState).map(
        (payload) => payload.state
      );
      const resetAt = states.findIndex(
        (state) => state === State.Stopped || state === State.None
      );
      if (
        resetAt !== -1 &&
        states
          .slice(resetAt + 1)
          .some((state) => state === State.Playing || state === State.Ready)
      ) {
        late.push({ i, states });
      }
      if (states[states.length - 1] !== State.None) {
        notNone.push({ i, states });
      }
    }
    t.check(
      'no playing or ready state follows the reset',
      late.length === 0,
      late.slice(0, 5)
    );
    t.check(
      'every reset ends in none',
      notNone.length === 0,
      notNone.slice(0, 5)
    );
    t.check(
      'position stays 0 for 1 s after the reset',
      moved.length === 0,
      moved.slice(0, 5)
    );
  },

  'ios-n6-play-empty-queue-is-noop': async (t) => {
    await setup(t);
    await t.step('play on an empty queue', () => TrackPlayer.play());
    t.check('playWhenReady stays false', !TrackPlayer.getPlayWhenReady());
    await t.step('add without play', () => TrackPlayer.add([track('n6-a')]));
    await t.wait(3_000);
    const { state } = await TrackPlayer.getPlaybackState();
    t.check('added track does not start', state !== State.Playing, { state });
    t.check(
      'no playWhenReady true event',
      !payloadsSince(t, 0, Event.PlaybackPlayWhenReadyChanged).some(
        (payload) => payload.playWhenReady === true
      )
    );
  },

  'ios-n6-reset-stop-play-stays-silent': resetStopThen('play', () =>
    TrackPlayer.play()
  ),

  'ios-n6-reset-stop-retry-loads-nothing': resetStopThen('retry', () =>
    TrackPlayer.retry()
  ),

  'ios-l1-paused-one-item-repeat-skip-next': pausedOneItemRepeatSkip(
    'skipToNext',
    () => TrackPlayer.skipToNext()
  ),

  'ios-l1-paused-one-item-repeat-skip-previous': pausedOneItemRepeatSkip(
    'skipToPrevious',
    () => TrackPlayer.skipToPrevious()
  ),

  'ios-l1-one-item-repeat-loops-at-end': async (t) => {
    await setup(t);
    await t.step('setQueue one item', () =>
      TrackPlayer.setQueue([track('l1-loop')])
    );
    await t.step('repeat queue', () =>
      TrackPlayer.setRepeatMode(RepeatMode.Queue)
    );
    await actThenState(t, 'play', () => TrackPlayer.play(), State.Playing);
    await t.wait(1_000);
    const { duration } = TrackPlayer.getProgress();
    const mark = t.events().length;
    await t.step('seek 2 s before the end', () =>
      TrackPlayer.seekTo(duration - 2)
    );
    await t.wait(5_000);
    const progress = TrackPlayer.getProgress();
    t.check('position wrapped to the start', progress.position < duration - 2, {
      duration,
      progress,
    });
    t.check('still playing', TrackPlayer.isPlaying());
    t.check(
      'queue did not end',
      payloadsSince(t, mark, Event.PlaybackQueueEnded).length === 0
    );
  },

  'ios-sf2-insert-before-one-item-keeps-active-track': async (t) => {
    await setup(t);
    await t.step('setQueue one item', () =>
      TrackPlayer.setQueue([track('sf2-current')])
    );
    await t.step('insert before it', () =>
      TrackPlayer.add([track('sf2-inserted')], 0)
    );
    const index = TrackPlayer.getActiveTrackIndex();
    const active = await TrackPlayer.getActiveTrack();
    t.check('active index moves to 1', index === 1, { index });
    t.check(
      'active track is unchanged',
      active?.title === 'sf2-current',
      active?.title
    );
  },

  // The event keeps the index the active track had when it was removed.
  'ios-remove-active-track-after-insert': async (t) => {
    await setup(t);
    await t.step('setQueue A', () => TrackPlayer.setQueue([track('A')]));
    await t.step('insert X Y before it', () =>
      TrackPlayer.add([track('X'), track('Y')], 0)
    );
    const changed = t.waitForEvent(
      Event.PlaybackActiveTrackChanged,
      (payload) => payload.lastTrack?.title === 'A'
    );
    await t.step('remove(2)', () => TrackPlayer.remove(2));
    const payload = await changed;
    t.check(
      'remove(2) reports A at 2 as the last track',
      payload?.lastIndex === 2,
      payload
    );
  },

  'ios-remove-repeated-index': async (t) => {
    await setup(t);
    await t.step('setQueue A B C', () =>
      TrackPlayer.setQueue([track('A'), track('B'), track('C')])
    );
    await t.step('remove([0, 0])', () => TrackPlayer.remove([0, 0]));
    const titles = TrackPlayer.getQueue().map((item) => item.title);
    t.check('only A is removed', titles.join('') === 'BC', titles);

    // Calls after it must still get an answer when the queue is now empty.
    await t.step('setQueue one item', () => TrackPlayer.setQueue([track('D')]));
    await t.step('remove([0, 0]) again', () => TrackPlayer.remove([0, 0]));
    t.check('queue is empty', TrackPlayer.getQueue().length === 0);
    await t.wait(1_000);
    await t.step('setQueue again', () => TrackPlayer.setQueue([track('E')]));
    await actThenState(t, 'play', () => TrackPlayer.play(), State.Playing);
    t.check('E is active', TrackPlayer.getActiveTrackIndex() === 0);
  },

  'ios-sf1-control-advances-at-end': swapAdvancesAtEnd(async () => {}),

  'ios-sf1-cache-swap-advances-at-end': swapAdvancesAtEnd(async (t) => {
    await t.step('configureAudioCache', () =>
      TrackPlayer.configureAudioCache({ maxBytes: 50_000_000 })
    );
  }),

  // The warm item exists once preloadNext resolves. Preloader never reports
  // completion for an item that no player is loading, so there is no event
  // to wait for.
  'ios-sf1-preload-swap-advances-at-end': swapAdvancesAtEnd(async (t) => {
    await t.step('preloadNext', () => TrackPlayer.preloadNext(1));
  }),
};
