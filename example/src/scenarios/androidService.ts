import { DevSettings, TurboModuleRegistry } from 'react-native';
import TrackPlayer, {
  Event,
  RepeatMode,
  State,
} from '@anojht/react-native-audio-player';

// @ts-expect-error – sure we can import this
import localTrack from '../assets/resources/pure.m4a';
import type { Scenario } from './types';

type ScenarioContext = Parameters<Scenario>[0];

const LOG_TAG = '[androidService]';

const track = (title: string, artwork?: string) => ({
  url: localTrack,
  title,
  artist: 'Test Artist',
  duration: 28,
  ...(artwork ? { artwork } : {}),
});

// With an artworkBase param, each track gets its own artwork URI, such as
// `${artworkBase}/a.png` for track A.
function scenarioTracks(t: ScenarioContext, titles: string[]) {
  const base = t.params.artworkBase;
  return titles.map((title) =>
    track(
      title,
      typeof base === 'string'
        ? `${base}/${title.toLowerCase()}.png`
        : undefined
    )
  );
}

interface NativeSetup {
  setupPlayer(options: object): Promise<void>;
}

// Calls the native module directly, so a JS-side setupPlayer memo cannot hide
// native behavior.
const nativeModule = () =>
  TurboModuleRegistry.get('TrackPlayer') as unknown as NativeSetup;

const settleWithin = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([
    promise.then(
      () => 'resolved',
      (error: { code?: string }) => `rejected:${error?.code ?? 'unknown'}`
    ),
    new Promise<string>((resolve) => setTimeout(() => resolve('pending'), ms)),
  ]);

async function startPlaying(t: ScenarioContext, titles: string[]) {
  await t.step('add', () => TrackPlayer.add(scenarioTracks(t, titles)));
  const playing = t.waitForEvent(
    Event.PlaybackState,
    (e) => e.state === State.Playing,
    8000
  );
  await t.step('play', () => TrackPlayer.play());
  t.check('playing', (await playing) !== undefined);
}

// The native sleep timer fires while the app is in the background, where JS
// timers stall, so its listener runs the background action.
function armSleepTimerAction(t: ScenarioContext) {
  const ms = Number(t.params.bgActionMs ?? 0);
  const action = String(t.params.bgAction ?? '');
  if (!(ms > 0) || !action) return;
  TrackPlayer.addEventListener(Event.SleepTimerExpired, async () => {
    console.log(`${LOG_TAG} sleep timer expired, running ${action}`);
    try {
      if (action === 'play') {
        await TrackPlayer.play();
      } else if (action === 'add') {
        await TrackPlayer.add(scenarioTracks(t, ['A', 'B']));
      } else {
        await TrackPlayer.updateMetadataForTrack(0, {
          title: `bg-update-${Date.now()}`,
        });
      }
      console.log(`${LOG_TAG} ${action} resolved`);
    } catch (error) {
      console.log(`${LOG_TAG} ${action} failed ${String(error)}`);
    }
  });
  return t.step('arm sleep timer', () =>
    TrackPlayer.setSleepTimer({ type: 'duration', ms })
  );
}

export const scenarios: Record<string, Scenario> = {
  'android-move-mirror': async (t) => {
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    await t.step('setQueue', () =>
      TrackPlayer.setQueue([track('A'), track('B'), track('C')])
    );
    await t.step('move(2, 1)', () => TrackPlayer.move(2, 1));
    const titles = TrackPlayer.getQueue().map((item) => item.title);
    t.check('queue after move is A, C, B', titles.join() === 'A,C,B', titles);
    const changed = t.waitForEvent(
      Event.PlaybackActiveTrackChanged,
      (e) => e.index === 1,
      5000
    );
    await t.step('skip(1)', () => TrackPlayer.skip(1));
    const payload = await changed;
    const active = await TrackPlayer.getActiveTrack();
    t.check('active track matches queue[1]', active?.title === titles[1], {
      active: active?.title,
      mirror: titles[1],
      event: payload?.track?.title,
    });
  },

  'android-now-playing-keeps-queue': async (t) => {
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    const ready = t.waitForEvent(
      Event.PlaybackState,
      (e) => e.state === State.Ready,
      5000
    );
    await t.step('add', () => TrackPlayer.add([track('A'), track('B')]));
    await ready;
    await t.step('updateNowPlayingMetadata', () =>
      TrackPlayer.updateNowPlayingMetadata({
        title: 'NP-OVERRIDE',
        artist: 'NP-ARTIST',
      })
    );
    await t.wait(1000);
    const active = await TrackPlayer.getActiveTrack();
    t.check(
      'active track title unchanged',
      active?.title === 'A',
      active?.title
    );
    t.check(
      'queue[0] title unchanged',
      TrackPlayer.getQueue()[0]?.title === 'A',
      TrackPlayer.getQueue()[0]?.title
    );
  },

  // Host-driven: the host reads the notification and media session after the
  // result and expects B's title, not the override.
  'android-now-playing-clears-on-skip': async (t) => {
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    const ready = t.waitForEvent(
      Event.PlaybackState,
      (e) => e.state === State.Ready,
      5000
    );
    await t.step('add', () => TrackPlayer.add([track('A'), track('B')]));
    await ready;
    await t.step('updateNowPlayingMetadata', () =>
      TrackPlayer.updateNowPlayingMetadata({
        title: 'NP-OVERRIDE',
        artist: 'NP-ARTIST',
      })
    );
    await t.wait(1000);
    const changed = t.waitForEvent(
      Event.PlaybackActiveTrackChanged,
      (e) => e.index === 1,
      5000
    );
    await t.step('skip(1)', () => TrackPlayer.skip(1));
    t.check('skipped to B', (await changed) !== undefined);
    await t.wait(1500);
  },

  // Host-driven: plays an ICY stream from the host media server, sets an
  // artist override, and waits for two stream titles. The host then expects
  // the latest stream title with the override artist.
  'android-now-playing-live-icy': async (t) => {
    const url = String(t.params.liveUrl ?? '');
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    await t.step('add', () =>
      TrackPlayer.add({
        url,
        title: 'Live',
        artist: 'Station',
        isLiveStream: true,
      })
    );
    const playing = t.waitForEvent(
      Event.PlaybackState,
      (e) => e.state === State.Playing,
      15000
    );
    await t.step('play', () => TrackPlayer.play());
    t.check('playing', (await playing) !== undefined);
    await t.step('updateNowPlayingMetadata', () =>
      TrackPlayer.updateNowPlayingMetadata({ artist: 'NP-STATION' })
    );
    const titles: string[] = [];
    const deadline = Date.now() + Number(t.params.icyWaitMs ?? 30000);
    while (titles.length < 2 && Date.now() < deadline) {
      const payload = await t.waitForEvent(
        Event.MetadataTimedReceived,
        undefined,
        Math.max(deadline - Date.now(), 1)
      );
      const title = JSON.stringify(payload ?? null).match(
        /StreamTitle='([^']*)'|"title":"([^"]*)"/
      );
      const value = title?.[1] ?? title?.[2];
      if (value && titles[titles.length - 1] !== value) titles.push(value);
    }
    t.check('two stream titles arrived', titles.length === 2, titles);
    t.log('stream titles', titles);
    console.log(
      `${LOG_TAG} live icy latest title ${titles[titles.length - 1]}`
    );
  },

  'android-setup-concurrent': async (t) => {
    const native = nativeModule();
    const first = native.setupPlayer({});
    const second = native.setupPlayer({});
    const [a, b] = await t.step('settle both', () =>
      Promise.all([settleWithin(first, 5000), settleWithin(second, 5000)])
    );
    t.check('first call resolves', a === 'resolved', a);
    t.check('second call resolves', b === 'resolved', b);
    const repeat = await t.step('repeat', () =>
      settleWithin(native.setupPlayer({}), 3000)
    );
    t.check('repeat call resolves', repeat === 'resolved', repeat);
  },

  'android-service-factory-at-setup': async (t) => {
    const startedAt = Date.now();
    let ranAt: number | undefined;
    TrackPlayer.registerPlaybackService(() => async () => {
      ranAt = Date.now() - startedAt;
    });
    await t.step('setup', () => nativeModule().setupPlayer({}));
    const resolvedAt = Date.now() - startedAt;
    await t.wait(2000);
    t.check('factory ran after setupPlayer', ranAt !== undefined, {
      ranAt,
      resolvedAt,
    });
  },

  // Host-driven: the host reads foreground and notification state with dumpsys.
  'android-pause-for-host': async (t) => {
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    if (t.params.grace !== undefined) {
      await t.step('updateOptions', () =>
        TrackPlayer.updateOptions({
          android: { stopForegroundGracePeriod: Number(t.params.grace) },
        })
      );
    }
    if (t.params.repeat) {
      await t.step('repeat track', () =>
        TrackPlayer.setRepeatMode(RepeatMode.Track)
      );
    }
    await startPlaying(t, ['A', 'B']);
    await t.wait(2000);
    if (t.params.pause !== false) {
      await t.step('pause', () => TrackPlayer.pause());
      t.log('paused', { at: Date.now() });
    }
    await armSleepTimerAction(t);
  },

  // Host-driven: sets up in the foreground, then the sleep timer adds tracks
  // after the host sends the app to the background.
  'android-background-add': async (t) => {
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    await armSleepTimerAction(t);
  },

  // Host-driven: the host swipes the app from recents and checks for a stale
  // notification.
  'android-add-without-play': async (t) => {
    await t.step('setup', () => TrackPlayer.setupPlayer({}));
    const ready = t.waitForEvent(
      Event.PlaybackState,
      (e) => e.state === State.Ready,
      5000
    );
    await t.step('add', () => TrackPlayer.add([track('A'), track('B')]));
    t.check('ready', (await ready) !== undefined);
    await t.wait(2000);
  },

  // Host-driven, two phases. Phase 1 starts playback, so the service starts on
  // every build, and reloads JS after posting its result. The host starts the
  // phase 2 collector before the reload. Phase 2 runs in the new JS runtime and
  // waits for the host to send `adb shell cmd media_session dispatch pause`.
  'android-service-factory-after-reload': async (t) => {
    let factoryRuns = 0;
    let remotePauses = 0;
    TrackPlayer.registerPlaybackService(() => async () => {
      factoryRuns += 1;
      TrackPlayer.addEventListener(Event.RemotePause, () => {
        remotePauses += 1;
      });
    });
    await t.step('setup', () => nativeModule().setupPlayer({}));

    if (t.params.phase !== 2) {
      await startPlaying(t, ['A']);
      await t.wait(2000);
      t.check('factory ran once before the reload', factoryRuns === 1, {
        factoryRuns,
      });
      const reloadMs = Number(t.params.reloadMs ?? 5000);
      setTimeout(() => DevSettings.reload(), reloadMs);
      return;
    }

    await t.wait(2000);
    t.check('factory ran once in the reloaded runtime', factoryRuns === 1, {
      factoryRuns,
    });
    console.log(`${LOG_TAG} reload phase 2 ready for remote pause`);
    const deadline = Date.now() + Number(t.params.remoteWaitMs ?? 60000);
    while (remotePauses === 0 && Date.now() < deadline) {
      await t.wait(250);
    }
    t.check('remote pause reached the new handler', remotePauses > 0, {
      remotePauses,
    });
  },
};
