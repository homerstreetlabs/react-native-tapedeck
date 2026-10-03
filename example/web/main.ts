import TrackPlayer, {
  Event,
  RepeatMode,
  State,
} from '@anojht/react-native-audio-player';

import {
  fetchScenario,
  postResult,
  runScenario,
  unknownScenarioResult,
} from '../src/scenarios/run';
import { scenarios as trackEvents } from '../src/scenarios/trackEvents';
import type { Scenario } from '../src/scenarios/types';

const media = 'http://127.0.0.1:8093';

// A production build loops a repeat-one track without the warning the
// queue's end used to print every time.
const repeatOneQuiet: Scenario = async (t) => {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
    original(...args);
  };
  try {
    await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
    await t.step('add A', () =>
      TrackPlayer.add({ url: `${media}/tiny.m4a?A`, title: 'A' })
    );
    await t.step('setRepeatMode(Track)', () =>
      TrackPlayer.setRepeatMode(RepeatMode.Track)
    );
    const playing = t.waitForEvent(
      Event.PlaybackState,
      (payload) => payload.state === State.Playing,
      15_000
    );
    await t.step('play', () => TrackPlayer.play());
    t.check('playing', (await playing) !== undefined);
    const loop = await t.waitForEvent(
      Event.PlaybackActiveTrackChanged,
      (payload) => payload.reason === 'repeat',
      15_000
    );
    t.check('loop reports repeat', loop !== undefined, loop);
    await t.step('setRepeatMode(Off)', () =>
      TrackPlayer.setRepeatMode(RepeatMode.Off)
    );
    const ended = await t.waitForEvent(
      Event.PlaybackQueueEnded,
      undefined,
      15_000
    );
    t.check('queue ends', ended !== undefined);
    await t.wait(500);
  } finally {
    console.warn = original;
  }
  t.check('no warnings in a production build', warnings.length === 0, warnings);
};

const registry: Record<string, Scenario> = {
  ...trackEvents,
  'web-repeat-one-quiet': repeatOneQuiet,
};

const status = document.getElementById('status')!;

// After the first click, which unlocks audio playback, keeps asking the
// collector for the next scenario so a host script can run a sequence.
async function runNext() {
  const request = await fetchScenario('web');
  if (!request) {
    status.textContent = 'waiting for a scenario';
    setTimeout(runNext, 1_000);
    return;
  }
  status.textContent = `running ${request.name}`;
  const scenario = registry[request.name];
  const result = scenario
    ? await runScenario('web', request.name, request.params, scenario)
    : unknownScenarioResult('web', request.name);
  await postResult('web', result);
  status.textContent = `${request.name}: ${result.passed ? 'passed' : 'failed'}`;
  setTimeout(runNext, 1_000);
}

document.getElementById('start')!.addEventListener('click', runNext, {
  once: true,
});
