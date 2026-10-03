import { DevSettings, NativeModules } from 'react-native';
import TrackPlayer, {
  Capability,
  Event,
  State,
} from '@anojht/react-native-audio-player';

// @ts-expect-error – sure we can import this
import pure from '../assets/resources/pure.m4a';
import type { Scenario, ScenarioContext } from './types';

// `RemoteCommandProbe` is a debug-only module in the example app. It adds an
// app-owned target to the play command and sends remote commands through
// the system, as the lock screen and Control Center do.
interface RemoteCommandProbe {
  addPlayTarget(): Promise<void>;
  playTargetCalls(): Promise<number>;
  sendCommand(command: number): Promise<boolean>;
}

const probe = () =>
  NativeModules.RemoteCommandProbe as RemoteCommandProbe | undefined;

const PLAY = 0;
const PAUSE = 1;

const iosOnly =
  (scenario: Scenario): Scenario =>
  async (t) => {
    if (t.platform !== 'ios') {
      t.log('iOS only');
      return;
    }
    t.check('RemoteCommandProbe is linked', probe() !== undefined);
    if (probe()) await scenario(t);
  };

async function playerWithOptions(t: ScenarioContext) {
  await t.step('setupPlayer', () => TrackPlayer.setupPlayer());
  await t.step('updateOptions', () =>
    TrackPlayer.updateOptions({
      capabilities: [Capability.Play, Capability.Pause, Capability.SkipToNext],
    })
  );
  await t.step('add', () =>
    TrackPlayer.add({ url: pure, title: 'Pure', artist: 'Remote' })
  );
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (payload) => payload.state === State.Playing,
    15_000
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('playing', (await playing) !== undefined);
}

const count = (t: ScenarioContext, event: Event, since: number) =>
  t
    .events()
    .slice(since)
    .filter((recorded) => recorded.event === event).length;

// Sends pause then play through the system. The app's own play target and
// the player's handler each run exactly once per command.
async function expectSingleDelivery(t: ScenarioContext) {
  const before = await t.step('app target calls before', () =>
    probe()!.playTargetCalls()
  );
  const mark = t.events().length;
  await t.step('send pause', () => probe()!.sendCommand(PAUSE));
  await t.wait(1_500);
  await t.step('send play', () => probe()!.sendCommand(PLAY));
  await t.wait(1_500);
  const after = await t.step('app target calls after', () =>
    probe()!.playTargetCalls()
  );
  t.check('app play target fired once', after - before === 1, {
    before,
    after,
  });
  const pauses = count(t, Event.RemotePause, mark);
  const plays = count(t, Event.RemotePlay, mark);
  t.check('RemotePause delivered once', pauses === 1, pauses);
  t.check('RemotePlay delivered once', plays === 1, plays);
}

const appTargetSurvivesSetup: Scenario = async (t) => {
  await t.step('add app play target', () => probe()!.addPlayTarget());
  await playerWithOptions(t);
  await t.step('updateOptions again', () =>
    TrackPlayer.updateOptions({
      capabilities: [Capability.Play, Capability.Pause],
    })
  );
  await expectSingleDelivery(t);
};

// Reloads JS 1.5 s after reporting, so the host can serve
// `ios-remote-commands-after-reload` to the reloaded bundle.
const setupThenReload: Scenario = async (t) => {
  await t.step('add app play target', () => probe()!.addPlayTarget());
  await playerWithOptions(t);
  setTimeout(() => DevSettings.reload(), 1_500);
};

const afterReload: Scenario = async (t) => {
  await playerWithOptions(t);
  await expectSingleDelivery(t);
};

export const scenarios: Record<string, Scenario> = {
  'ios-remote-app-target-survives-setup': iosOnly(appTargetSurvivesSetup),
  'ios-remote-commands-reload': iosOnly(setupThenReload),
  'ios-remote-commands-after-reload': iosOnly(afterReload),
};
