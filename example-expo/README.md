# react-native-audio-player Expo SDK 55 example

Minimal Expo SDK 55 (RN 0.83.6 / React 19.2.0) app that consumes
`react-native-audio-player` via the bundled config plugin.

The plugin handles:

- iOS `UIBackgroundModes` (background audio).
- Android Auto manifest plumbing + `automotive_app_desc` XML.
- (Opt-in) iOS CarPlay scene configuration.
- (Opt-in) Android Google Cast `OptionsProvider`.

## Running

This example lives in the root workspace. From the repository root:

```sh
yarn                        # installs deps + runs postinstall (creates the workspace symlink)
yarn build                  # builds the library + Expo config plugin
yarn example-expo prebuild  # generates ios/ and android/ via expo prebuild
yarn example-expo ios       # or: yarn example-expo android
```

**Note:** `yarn install` runs a `postinstall` script
(`scripts/link-self-into-workspaces.js`) that symlinks
`react-native-audio-player` into `example-expo/node_modules/`. Yarn 3's
`nmHoistingLimits: workspaces` doesn't do this on its own for the root
package. If you see a `PluginError: Failed to resolve plugin for module
"react-native-audio-player"`, re-run `yarn` from the repo root.

`expo prebuild` invokes the plugin, so the generated native projects
already contain the manifest/Info.plist entries the library requires.

## Toggling the optional features

Edit `app.json` and re-run `yarn example-expo prebuild --clean`:

```json
{
  "expo": {
    "plugins": [
      [
        "react-native-audio-player",
        {
          "iosBackgroundAudio": true,
          "carPlay": true,
          "androidCast": { "optionsProviderClassName": "com.example.MyCastOptionsProvider" },
          "androidAuto": true
        }
      ]
    ]
  }
}
```

See [`docs/expo-config-plugin.md`](../docs/expo-config-plugin.md) for the
full option reference.
