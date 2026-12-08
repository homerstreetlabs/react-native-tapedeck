# react-native-audio-player

> **Fork notice.** This is an Apache-2.0 fork of [`react-native-track-player`](https://github.com/doublesymmetry/react-native-track-player) by [Double Symmetry](https://github.com/doublesymmetry), taken at commit [`602d5459`](https://github.com/doublesymmetry/react-native-track-player/commit/602d5459ec65b46c5f386e564432af7288e38678), the last commit under the Apache-2.0 license. It is not affiliated with or endorsed by Double Symmetry. See [Credits](#credits), [`NOTICE`](./NOTICE) and [`LICENSE`](./LICENSE).

A fully-fledged audio module for React Native music, podcast, and live-stream apps. Background playback, lock-screen / Control Center / notification / CarPlay / Android Auto controls, Google Cast, audio caching, gapless preloading, AirPlay routing, sleep timer, browse trees, and more.

- **Targets:** React Native 0.83.6 / React 19.2 / Expo SDK 55 (new architecture only — legacy arch is dropped).
- **Platforms:** iOS 15+ (UIScene; CarPlay-ready), Android 10+ (Media3 backend), web (Shaka Player).
- **License:** Apache-2.0.

## Installation

```sh
yarn add react-native-audio-player
# or
npm install react-native-audio-player
```

### Expo (managed / prebuild)

Add the bundled config plugin to your `app.json` / `app.config.js`:

```json
{
  "expo": {
    "plugins": [
      [
        "react-native-audio-player",
        {
          "iosBackgroundAudio": true,
          "carPlay": false,
          "androidCast": false,
          "androidAuto": true
        }
      ]
    ]
  }
}
```

Then run `npx expo prebuild --clean` (or rely on EAS Build). The plugin handles `UIBackgroundModes`, the CarPlay `UIApplicationSceneManifest` entry, the Android Auto manifest plumbing, and the Cast `OptionsProvider` meta-data. See [`docs/expo-config-plugin.md`](./docs/expo-config-plugin.md) for the full option reference.

### Bare React Native

For bare RN projects, add the equivalent entries to `ios/<App>/Info.plist` and `android/app/src/main/AndroidManifest.xml`. The [example app](./example) is a complete reference. Both example apps (bare and Expo) target the versions Expo SDK 55 ships.

## Quick start

```ts
import TrackPlayer, {
  Capability,
  useActiveMediaItem,
  useProgress,
} from 'react-native-audio-player';

await TrackPlayer.setupPlayer();
await TrackPlayer.updateOptions({
  capabilities: [
    Capability.Play,
    Capability.Pause,
    Capability.SkipToNext,
    Capability.SkipToPrevious,
    Capability.SeekTo,
  ],
});

await TrackPlayer.add([
  {
    url: 'https://example.com/audio.mp3',
    title: 'Track Title',
    artist: 'Track Artist',
    artwork: 'https://example.com/cover.jpg',
    mediaId: 'track-1', // stable id; used for progress sync, browse trees, etc.
  },
]);

await TrackPlayer.play();
```

In a React component:

```tsx
function NowPlaying() {
  const track = useActiveMediaItem();
  const { position, duration } = useProgress();
  return (
    <>
      <Text>{track?.title ?? 'Not playing'}</Text>
      <Text>{position.toFixed(0)}s / {duration.toFixed(0)}s</Text>
    </>
  );
}
```

## What's in this fork

The library has been rewritten and modernised on top of the upstream alpha. New since the fork:

| Feature | Doc |
|---|---|
| TurboModule + JSI: synchronous `getProgress`, `getQueue`, `isPlaying`, `getPlayWhenReady`, `getActiveTrackIndex` | [`docs/sync-getters.md`](./docs/sync-getters.md) |
| Stream-driven metadata auto-merge (ICY / ID3 → active item → lock screen / CarPlay / Auto) + `MediaMetadataChanged` event | [`docs/stream-metadata.md`](./docs/stream-metadata.md) |
| Typed `Track.extras` + `useActiveMediaItem` hook | [`docs/media-item-extras.md`](./docs/media-item-extras.md) |
| Progress Sync — periodic POST to your endpoint + native per-track position cache that survives hard kills | [`docs/progress-sync.md`](./docs/progress-sync.md) |
| iOS AirPods double/triple-press as seek (`iosNextPreviousCommandsSkip`) | [`docs/ios-remote-commands.md`](./docs/ios-remote-commands.md) |
| Sleep timer with x² fade-out | API reference (`setSleepTimer` / `getSleepTimer`) |
| Background preloading via Media3 / iOS composition swap-in | API reference (`preloadNext` / `cancelPreload`) |
| Audio cache with LRU eviction + cache-key transform | [`docs/design/audio-cache.md`](./docs/design/audio-cache.md) |
| CarPlay (Now Playing + in-dashboard search + tab bar) | [`docs/integration/carplay.md`](./docs/integration/carplay.md) |
| Android Auto browse tree + in-dashboard search | [`docs/integration/android-auto.md`](./docs/integration/android-auto.md) |
| Google Cast (Chromecast) opt-in subspec | API reference (`castGetState` / `castGetDevices` / `castConnect` / `castDisconnect`, `<CastButton/>`) |
| AirPlay route picker component | API reference (`<AirPlayRoutePicker/>`) |
| Bridgeless / new-architecture native fabric components | — |
| Expo config plugin (`react-native-audio-player` in `plugins`) | [`docs/expo-config-plugin.md`](./docs/expo-config-plugin.md) |

## Features

- **Lock screen + Control Center + notification + CarPlay + Android Auto** — populated automatically from your queue items, kept fresh by the stream-metadata merger.
- **Media controls work without handlers** — play, pause, stop, next, previous, seek and jump commands from the lock screen, notification, headset, car or browser are carried out by the player. Add a listener for a `Remote*` event only when you want to decide what that command does. See [Playback Service](./docs/docs/basics/playback-service.md#remote-events).
- **Background audio** on both platforms with the right manifests / Info.plist keys (the Expo plugin sets them; the bare example is the reference).
- **Local files, network streams, HLS / DASH / SmoothStreaming** — adaptive bitrate where the source supports it.
- **Synchronous state getters** read from in-memory mirrors — safe to call from render paths, gesture handlers, and hot event loops.
- **React hooks** for the common shapes: `usePlaybackState`, `useIsPlaying`, `useProgress`, `useActiveMediaItem` / `useActiveTrack`, `usePlayWhenReady`, `useTrackPlayerEvents`.
- **Typed events** end-to-end — `addEventListener(Event.X, handler)` resolves the payload type for `handler` from the event name.

## API reference

The full Docusaurus site under [`docs/`](./docs) is the canonical reference. Quick links to the most-used pages:

- [Lifecycle](./docs/docs/api/functions/lifecycle.md): `setupPlayer`, `registerPlaybackService`, `addEventListener`.
- [Player](./docs/docs/api/functions/player.md): `play`, `pause`, `seekTo`, `getProgress`, `isPlaying`, etc.
- [Queue](./docs/docs/api/functions/queue.md): `add`, `remove`, `move`, `skipToNext`, `getQueue`, `setQueue`.
- [Car browsing](./docs/docs/api/functions/browse.md): `setBrowseTree`, `clearBrowseTree`, `getBrowseTreeInfo`.
- [Events](./docs/docs/api/events.md): the full event enum + payload shapes.
- [Hooks](./docs/docs/api/hooks.md): every published React hook.
- [Track](./docs/docs/api/objects/track.md) / [UpdateOptions](./docs/docs/api/objects/update-options.md) / [PlayerOptions](./docs/docs/api/objects/player-options.md).

## Development

```sh
yarn install
yarn build      # builds library + Expo config plugin
yarn test       # 14 suites / 150+ assertions
yarn typecheck
yarn lint

# run the example apps
yarn example ios            # bare RN example, iOS
yarn example android        # bare RN example, Android
yarn example-expo prebuild  # generate native projects for the Expo example
yarn example-expo ios       # run the Expo example
```

Pre-push gate: `bash scripts/pre-push-checks.sh` runs the typecheck / lint / test / build suite plus a handful of native-build foot-gun checks. Lefthook wires it into `git push`.

## Contributing

Bug reports, design discussions and pull requests are welcome through GitHub issues and pull requests. See [`CONTRIBUTING.md`](./CONTRIBUTING.md).

Do not port code from versions of `react-native-track-player` later than the fork point. They are under a different license.

## Release

```sh
yarn release [major | minor | patch | --increment=<version>]
```

Drives [release-it](https://github.com/release-it/release-it). On release: changelog regenerated from conventional commits, version bumped, tag pushed, plugin + library rebuilt, package published.

## Credits

This library exists because of the people who built `react-native-track-player`.

- **[Guilherme Chaguri](https://github.com/Guichaguri)** created `react-native-track-player` in 2017 and wrote its first versions.
- **[Double Symmetry](https://github.com/doublesymmetry)** and **[David Chavez](https://github.com/dcvz)** maintained and developed it for years, and also wrote [SwiftAudioEx](https://github.com/doublesymmetry/SwiftAudioEx) and KotlinAudio, the native players this fork builds on.
- **Every contributor** to the original project. Their commits are kept in this repository's history with their original authorship.

The original work is copyright David Chavez and contributors, licensed under Apache-2.0. SwiftAudioEx is copyright Double Symmetry, licensed under MIT. [`NOTICE`](./NOTICE) has the full attribution and the fork point.

If you want the original project with commercial support, use [`react-native-track-player`](https://github.com/doublesymmetry/react-native-track-player).

## Built with AI

The work in this fork after the fork point was written largely by AI coding agents, directed and reviewed by the maintainer. That covers the new features, the bug fixes, the tests and most of the documentation.

What that means in practice:

- Every change went through pull requests with type checks, lint, unit tests and native builds for iOS and Android.
- Changes to playback, CarPlay and Android Auto were also run on simulators, emulators and real devices before release.
- No code was copied from versions of the original project later than the fork point. Fixes for problems that also exist there were written from this fork's own code.
- Mistakes are still possible. Review the code for your own use, and report anything wrong in an issue.
