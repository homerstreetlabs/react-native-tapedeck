---
sidebar_position: 1
---

# Intro

A fully-fledged audio module for React Native music, podcast, and live-stream
apps. Provides background playback, external media controls (lock screen,
Control Center, notification, CarPlay, Android Auto), and a rich set of hooks
for the common UI shapes.

Targets **React Native 0.83.6 / React 19.2** and **Expo SDK 55** (new
architecture only).

## What's new in this fork

This is a private Apache-2.0 fork rewritten on top of upstream's last
Apache-2.0 commit. Notable additions relative to upstream:

- **TurboModule + JSI sync getters** — `getProgress`, `getQueue`,
  `isPlaying`, `getPlayWhenReady`, `getActiveTrackIndex` return directly
  (no Promise, no main-thread hop). See [Synchronous getters](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/sync-getters.md).
- **Stream-driven metadata** — ICY radio and ID3 podcast streams merge
  into the active queue item automatically, propagating to the lock
  screen, CarPlay, Android Auto. New `MediaMetadataChanged` event for
  the merged view. See [Stream metadata](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/stream-metadata.md).
- **Typed `Track.extras`** + `useActiveMediaItem` hook. See
  [Media item extras](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/media-item-extras.md).
- **Progress Sync** — periodic POST of the current position to your
  endpoint, with native persistence that survives hard kills. See
  [Progress Sync](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/progress-sync.md).
- **iOS AirPods gestures** — `iosNextPreviousCommandsSkip` re-routes
  double/triple-press to seek instead of changing tracks. See
  [iOS remote commands](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/ios-remote-commands.md).
- **Expo config plugin** — drops manual `Info.plist` / `AndroidManifest.xml`
  edits. See [Expo config plugin](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/expo-config-plugin.md).
- **Sleep timer**, **background preloading**, **audio cache** with
  cache-key transform, **CarPlay** (Now Playing + browse + tab bar),
  **Android Auto** (browse + search), **Google Cast** (opt-in subspec).

## Features

* **Lightweight** — only the parts you import end up in your bundle.
* **Multi-platform** — Android (Media3), iOS (AVFoundation + SwiftAudioEx), web (Shaka Player).
* **Media controls** — events from Bluetooth devices, the lock screen, the system notification, smartwatches, AirPods, CarPlay, Android Auto.
* **Local or network, files or streams** — adaptive-bitrate via DASH, HLS, SmoothStreaming.
* **Caching** — built-in LRU cache for offline playback and bandwidth savings.
* **Background support** — playback continues when the app is backgrounded.
* **Customisable** — notification icons, control-centre capabilities, rate, pitch algorithm.
* **React hooks** — `usePlaybackState`, `useIsPlaying`, `useProgress`, `useActiveMediaItem`, `useTrackPlayerEvents`, `usePlayWhenReady`.

## Example

```ts
import TrackPlayer, {
  Capability,
  RepeatMode,
} from 'react-native-tapedeck';

const setup = async () => {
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

  await TrackPlayer.add({
    url: 'https://example.com/audio.mp3',
    title: 'Track Title',
    artist: 'Track Artist',
    artwork: 'https://example.com/cover.jpg',
    mediaId: 'track-1',
  });

  TrackPlayer.setRepeatMode(RepeatMode.Queue);
  await TrackPlayer.play();
};
```

If you want detailed information about the API, head to the [API Reference](./api/functions/lifecycle.md).
Walk through a full setup in [Installation](./basics/installation.mdx) and
[Getting Started](./basics/getting-started.md). The repository's `example/` and
`example-expo/` directories ship runnable apps that exercise every feature.
