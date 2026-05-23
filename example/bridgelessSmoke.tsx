// Modified 2026-05-10 for react-native-audio-player: alternate entry point
// for the A.1.c bridgeless smoke test. Registers a minimal app whose only
// screen is `BridgelessSmokeTest` so a reviewer can boot the example app
// in bridgeless mode and exercise the typed-event path end-to-end without
// scrolling past unrelated UI.
//
// Usage (set the JS bundle entry via Metro):
//   yarn example start --entry-file bridgelessSmoke.tsx
//   yarn example ios   # or `yarn example android` in another shell
//
// RN 0.85 enables bridgeless implicitly when `newArchEnabled=true` (Android
// gradle.properties) / `RCT_NEW_ARCH_ENABLED=1` (iOS Podfile), both of which
// the example already sets. No extra `bridgelessEnabled` flag is needed —
// see `CONTRIBUTING.md` "Bridgeless smoke test (A.1.c)".

import { AppRegistry, SafeAreaView, StyleSheet } from 'react-native';
import TrackPlayer from '@anojht/react-native-audio-player';

import { name as appName } from './app.json';
import { BridgelessSmokeTest } from './src/components/BridgelessSmokeTest';
import { PlaybackService } from './src/services';

function SmokeApp() {
  return (
    <SafeAreaView style={styles.root}>
      <BridgelessSmokeTest />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#fff' },
});

AppRegistry.registerComponent(appName, () => SmokeApp);
TrackPlayer.registerPlaybackService(() => PlaybackService);
