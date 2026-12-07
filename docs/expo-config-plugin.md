# Expo Config Plugin

`react-native-audio-player` ships an Expo config plugin so projects using
**Expo SDK 55** (or any RN app that runs `expo prebuild`) can wire up the
required native configuration without editing `Info.plist`,
`AndroidManifest.xml`, or `gradle.properties` by hand.

## Quick start

```json
// app.json / app.config.js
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

Then:

```sh
npx expo prebuild --clean
```

Defaults are conservative — background audio is on, the optional
features (CarPlay, Cast) are off — so passing `["react-native-audio-player"]`
without options is also valid.

## Options

| Option                | Type                                    | Default | What it does                                                                                                 |
| --------------------- | --------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `iosBackgroundAudio`  | `boolean`                               | `true`  | Adds `audio` to `UIBackgroundModes`. Required for lock-screen playback on iOS.                               |
| `carPlay`             | `boolean \| CarPlayProps`               | `false` | Injects the `UIApplicationSceneManifest` entry for a CarPlay template scene. See [CarPlay](#carplay) below.   |
| `androidCast`         | `boolean \| AndroidCastProps`           | `false` | Adds the Google Cast `OPTIONS_PROVIDER_CLASS_NAME` `<meta-data>` to `AndroidManifest.xml` and flips the library's Cast Gradle property to `true`. |
| `androidAuto`         | `boolean \| AndroidAutoProps`           | `true`  | Adds the `com.google.android.gms.car.application` `<meta-data>` and writes `res/xml/automotive_app_desc.xml` if it doesn't already exist. |

### CarPlay

```json
{
  "carPlay": {
    "sceneClassName": "CPTemplateApplicationScene",
    "sceneConfigurationName": "RNAudioPlayerCarPlayScene",
    "sceneDelegateClassName": "MyAppCarPlaySceneDelegate"
  }
}
```

- `sceneDelegateClassName` defaults to `RNAudioPlayerCarPlaySceneDelegate`,
  the class shipped by the bare-RN example app. **Production apps will
  almost always want to provide their own delegate** so they control the
  template tree, search, and Now Playing handling.
- The plugin does **not** add the `com.apple.developer.carplay-audio`
  entitlement to your provisioning profile — that's a one-time setup in
  the Apple Developer portal.

`CarPlayProps` also accepts:

| Option        | Type      | Default | What it does |
| ------------- | --------- | ------- | ------------ |
| `autoStartJs` | `boolean` | `false` | Lets CarPlay start the app's JS when it launches the app. Appends `audioPlayerStartJavaScriptForCarPlay` to `AppDelegate.swift` and overrides `scene(_:willConnectTo:options:)` in `SceneDelegate.swift` to show the window React Native was started in. Applies to projects whose `SceneDelegate` subclasses `ExpoAppSceneDelegate` (Expo SDK 58 and later) and does nothing otherwise. See [docs/integration/carplay.md](./integration/carplay.md#starting-js-when-carplay-launches-the-app-opt-in). |

```json
["react-native-audio-player", { "carPlay": { "autoStartJs": true } }]
```

### Cast

```json
{
  "androidCast": {
    "optionsProviderClassName": "com.example.MyCastOptionsProvider"
  }
}
```

If you omit `optionsProviderClassName` the plugin points at the bundled
`com.anojht.audioplayer.cast.CastOptionsProviderImpl`. Production
apps usually need a custom provider so they can set the receiver app id
and supported media types.

The plugin also adds `react_native_audio_player_enable_cast=true` to
`gradle.properties`, which the library's `build.gradle` reads to compile
in the Cast SDK glue code. Without that flag the Cast calls are no-ops.

### Android Auto

Most apps don't need to override anything here — the library's own
`AndroidManifest.xml` already declares `RNAudioPlayerBrowserService` and
`automotive_app_desc`, and manifest-merging brings them into the host
app. The plugin just makes sure the host app's main `<application>` also
carries the `com.google.android.gms.car.application` metadata (some
launcher quirks fail to pick it up via manifest-merging alone) and that
`res/xml/automotive_app_desc.xml` exists.

Pass `"androidAuto": false` if you're shipping your own automotive
integration and don't want the library's metadata to "win".

`AndroidAutoProps`:

| Prop                        | Type      | Default                 | What it does |
| --------------------------- | --------- | ----------------------- | ------------ |
| `automotiveAppDescResource` | `string`  | `'automotive_app_desc'` | Name of the automotive description XML resource. |
| `autoStartJs`               | `boolean` | `false`                 | Adds `<meta-data android:name="com.anojht.audioplayer.AUTO_START_JS" android:value="true" />`. When Android Auto starts browsing after the app process was killed, the library binds its playback service and runs the headless task registered with `registerPlaybackService`, so your code can call `setupPlayer()` and `setBrowseTree()`. See [docs/integration/android-auto.md](./integration/android-auto.md#starting-js-on-a-cold-start-opt-in). |

```json
["react-native-audio-player", { "androidAuto": { "autoStartJs": true } }]
```

## How the plugin discovers the package

The plugin is exposed via `app.plugin.js` at the package root, so Expo
resolves it from the package name. There is no separate `expo-module`
dependency to install.

## Bare React Native (no Expo)

The plugin only runs during `expo prebuild` / EAS Build. If your project
is fully bare RN, see the [bare example app](../example) for the
Info.plist / AndroidManifest / gradle.properties entries you'd add by
hand — they are the same edits the plugin makes programmatically.
