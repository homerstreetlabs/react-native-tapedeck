# Example App

Bare React Native example exercising the full `react-native-audio-player`
surface. A companion Expo example lives next door at [`../example-expo`](../example-expo).

## Running

```sh
git clone git@github.com:anojht/react-native-audio-player.git
cd react-native-audio-player
yarn
yarn build
cd example
yarn
cd ios && pod install && cd ..
```

Then `yarn ios` / `yarn android` from inside `example/`, or `yarn example ios`
/ `yarn example android` from the repository root.

## Library development

The example app is the primary way to exercise library changes end-to-end.

### TS / JS

The `src/` workspace under the repo root is the library source. Edits there are
picked up automatically by the bundled Metro config in `example/metro.config.js`
on next reload — no separate watch process is needed.

### iOS native

```sh
yarn ios:ide          # from inside example/
yarn example ios:ide  # from the repo root
```

Open the workspace in Xcode; library Swift / Obj-C++ sources are listed under
the `Pods/Development Pods/react-native-audio-player` group. Edit in place and
re-run.

### Android native

```sh
yarn android:ide          # from inside example/
yarn example android:ide  # from the repo root
```

Library Kotlin / Java sources are listed under the `react-native-audio-player`
module in Android Studio.

## Android Auto demo

The example registers a small two-level browse tree at startup via
`TrackPlayer.setBrowseTree(...)` (see `example/src/services/BrowseTreeService.ts`).
The tree is dormant until a MediaBrowser client connects.

To exercise it, run the example on a device or emulator and connect the
**Android Auto Desktop Head Unit (DHU)**:
<https://developer.android.com/training/cars/testing/dhu>. The example
should appear in the Auto launcher; opening it lists "News" / "Music"
categories and their (mock) playable items. Tapping a playable item fires
the `RemotePlayId` event, which the host app would typically handle by
loading the corresponding track.

DHU is **not** required to run the example normally — `setBrowseTree` is a
no-op on iOS/web and is dormant on Android until Auto connects.

## KotlinAudio (vendored)

The Kotlin player core lives under
`android/src/main/java/com/doublesymmetry/kotlinaudio/` as vendored source —
no external Maven dependency, no separate publish step. Edit in place.
