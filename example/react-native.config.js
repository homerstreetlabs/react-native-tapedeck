const path = require('path');

const libRoot = path.join(__dirname, '..');

// Scoped npm names break both CocoaPods (splits on '/') and Gradle
// (derives ':anojht_react-native-audio-player' as the project name).
//
// iOS fix: override podspecPath so CocoaPods finds the unscoped podspec.
// Android fix: disable autolinking here — settings.gradle manually
// includes ':react-native-audio-player' with the correct projectDir.
module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
  dependencies: {
    '@anojht/react-native-audio-player': {
      root: libRoot,
      platforms: {
        ios: {
          podspecPath: path.join(libRoot, 'react-native-audio-player.podspec'),
        },
        android: null,
      },
    },
  },
};
