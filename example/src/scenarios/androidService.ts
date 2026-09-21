import { TurboModuleRegistry } from 'react-native';
import TrackPlayer, { Event, State } from '@anojht/react-native-audio-player';

// @ts-expect-error – sure we can import this
import localTrack from '../assets/resources/pure.m4a';
import type { Scenario } from './types';

const LOG_TAG = '[androidService]';

const track = (title: string, artwork?: string) => ({
  url: localTrack,
  title,
  artist: 'Test Artist',
  duration: 28,
  ...(artwork ? { artwork } : {}),
});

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
};
