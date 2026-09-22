import TrackPlayer, { Event, State } from '@anojht/react-native-audio-player';

// @ts-expect-error – sure we can import this
import pure from '../assets/resources/pure.m4a';
import type { Scenario, ScenarioContext } from './types';

// Resuming from the stopped state on Android.
//
// `stop()` unloads the item but keeps the queue, which leaves media3 idle,
// so a resume has to reload before playback can run. `play()` always did;
// `setPlayWhenReady(true)` used to set the flag and stop there, leaving the
// player frozen with `getPlayWhenReady()` and `getPlaybackState()` in open
// disagreement. The first scenario is that defect. The other two guard the
// paths that must not move with the fix: `play()` after `stop()`, and the
// same setter call after `pause()`, where the player is still loaded and
// media3 resumes on its own.
//
// Android only. iOS and web diverge here deliberately. A bundled asset keeps
// network conditions out of the result.

const PLAY_WAIT_MS = 20_000;
const RESUME_WAIT_MS = 15_000;
const SAMPLE_GAP_MS = 2_000;
// The later-play probe has to tell continuous playback apart from a wrongful
// restart. A restart lands near PROBE_WAIT_MS, so the probe first builds up
// PROBE_BUILDUP_MS of playback, putting the position far enough above that
// for the comparison to discriminate wherever the earlier stop() landed.
const PROBE_BUILDUP_MS = 4_000;
const PROBE_WAIT_MS = 2_500;

const track = () => ({
  url: pure,
  title: 'Android player',
  artist: 'Test Artist',
  duration: 28,
});

const position = () => TrackPlayer.getProgress().position;

function skipOffAndroid(t: ScenarioContext) {
  if (t.platform === 'android') return false;
  t.log('Android only, skipped', t.platform);
  return true;
}

// Two samples at least SAMPLE_GAP_MS apart prove whether the clock moved.
async function samplePosition(t: ScenarioContext, label: string) {
  const first = position();
  await t.wait(SAMPLE_GAP_MS);
  const second = position();
  const advancedBy = second - first;
  t.log(`${label} position samples`, { first, second, advancedBy });
  return { first, second, advancedBy };
}

// Plays the bundled asset for a few seconds, so the player is genuinely
// running before the stop() or pause() under test.
async function playForAWhile(t: ScenarioContext) {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('add one track', () => TrackPlayer.add([track()]));
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    PLAY_WAIT_MS
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('initial play reaches playing', (await playing) !== undefined);
  await t.wait(5_000);
  const before = position();
  t.log('position before the interruption', before);
  t.check('playback advanced before the interruption', before > 1, before);
  return before;
}

// Records where the clock sits once the player is stopped or paused, and
// proves it is no longer advancing.
async function idleAfter(
  t: ScenarioContext,
  label: 'stop' | 'pause',
  expectedState: State
) {
  const reached = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === expectedState,
    8_000
  );
  await t.step(label, () =>
    label === 'stop' ? TrackPlayer.stop() : TrackPlayer.pause()
  );
  t.log(`${label} state event`, await reached);
  await t.wait(500);
  const samples = await samplePosition(t, `while ${label}ped`);
  t.check(
    `playback is not advancing after ${label}`,
    samples.advancedBy < 0.5,
    samples
  );
  const state = await t.step(`playback state after ${label}`, () =>
    TrackPlayer.getPlaybackState()
  );
  t.log(`playback state after ${label}`, state);
  return samples.second;
}

// Asserts that a resume request reached actual playback. Arms the waiters
// before the call that should trigger them.
async function expectResume(
  t: ScenarioContext,
  label: string,
  resume: () => Promise<unknown>,
  { viaPlayWhenReady }: { viaPlayWhenReady: boolean }
) {
  const pwrChanged = viaPlayWhenReady
    ? t.waitForEvent(
        Event.PlaybackPlayWhenReadyChanged,
        (payload) => payload.playWhenReady,
        8_000
      )
    : undefined;
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    RESUME_WAIT_MS
  );
  await t.step(label, resume);

  if (pwrChanged) {
    // getPlayWhenReady() reads a volatile mirror fed by an async flow
    // collector, so wait for the event before asserting on the mirror.
    const payload = await pwrChanged;
    t.check(
      'PlaybackPlayWhenReadyChanged(true) arrives',
      payload !== undefined,
      payload
    );
    t.check('getPlayWhenReady() is true', TrackPlayer.getPlayWhenReady());
  }

  const reached = await playing;
  t.check(`${label} reaches playing`, reached !== undefined, reached);
  const samples = await samplePosition(t, `after ${label}`);
  t.check(`${label} advances the position`, samples.advancedBy > 0.5, samples);
  const state = await t.step(`playback state after ${label}`, () =>
    TrackPlayer.getPlaybackState()
  );
  t.check(`state is playing after ${label}`, state.state === State.Playing, {
    state,
  });
  return samples;
}

function checkQueueKept(t: ScenarioContext) {
  const queue = TrackPlayer.getQueue().length;
  const index = TrackPlayer.getActiveTrackIndex();
  t.check('queue and index kept', queue === 1 && index === 0, { queue, index });
}

// The defect: stop() then setPlayWhenReady(true) has to resume, at the same
// point play() would have resumed from, and has to consume the pending
// restart on the way.
const stopThenSetPlayWhenReady: Scenario = async (t) => {
  if (skipOffAndroid(t)) return;
  await playForAWhile(t);
  const stoppedAt = await idleAfter(t, 'stop', State.Stopped);
  t.log('position when stopped', stoppedAt);
  const samples = await expectResume(
    t,
    'setPlayWhenReady(true) after stop()',
    () => TrackPlayer.setPlayWhenReady(true),
    { viaPlayWhenReady: true }
  );
  // Near zero and well below the stop point, so a resume that kept the
  // retained position fails wherever that position happened to be.
  t.check(
    'setPlayWhenReady(true) after stop() restarts near 0',
    samples.first < 2 && samples.first < stoppedAt - 2,
    { stoppedAt, resumedAt: samples.first }
  );
  checkQueueKept(t);

  // stop() arms a restart that play() consumes. If the resume leaves it
  // armed, an ordinary play() later in the session jumps back to the start
  // mid-playback instead of doing nothing.
  await t.wait(PROBE_BUILDUP_MS);
  const beforePlay = position();
  t.check(
    'position built up before the play() probe',
    beforePlay > 4,
    beforePlay
  );
  await t.step('play() once already playing', () => TrackPlayer.play());
  await t.wait(PROBE_WAIT_MS);
  const afterPlay = position();
  t.check(
    'a later play() does not jump back to the start',
    afterPlay >= beforePlay + 1,
    { beforePlay, afterPlay }
  );
};

// Guard: stop() then play() restarts the current track from 0, keeping the
// queue and the active index. Released behaviour.
const stopThenPlay: Scenario = async (t) => {
  if (skipOffAndroid(t)) return;
  await playForAWhile(t);
  await idleAfter(t, 'stop', State.Stopped);
  const samples = await expectResume(
    t,
    'play() after stop()',
    () => TrackPlayer.play(),
    { viaPlayWhenReady: false }
  );
  t.check(
    'play() after stop() restarts near 0',
    samples.first < 4,
    samples.first
  );
  checkQueueKept(t);
};

// Guard: pause() then setPlayWhenReady(true) resumes from the paused
// position, because pause() leaves the player loaded. This is the path the
// fix must not touch.
const pauseThenSetPlayWhenReady: Scenario = async (t) => {
  if (skipOffAndroid(t)) return;
  const before = await playForAWhile(t);
  const pausedAt = await idleAfter(t, 'pause', State.Paused);
  t.log('position when paused', { before, pausedAt });
  const samples = await expectResume(
    t,
    'setPlayWhenReady(true) after pause()',
    () => TrackPlayer.setPlayWhenReady(true),
    { viaPlayWhenReady: true }
  );
  t.check('resume keeps the paused position', samples.first >= pausedAt - 1, {
    pausedAt,
    resumedAt: samples.first,
  });
};

export const scenarios: Record<string, Scenario> = {
  'android-stop-then-set-play-when-ready': stopThenSetPlayWhenReady,
  'android-stop-then-play': stopThenPlay,
  'android-pause-then-set-play-when-ready': pauseThenSetPlayWhenReady,
};
