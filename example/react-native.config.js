const path = require('path');

const libRoot = path.join(__dirname, '..');

// Scoped npm names break both CocoaPods (splits on '/') and Gradle
// (derives ':anojht_react-native-audio-player' as the project name).
// Fix: register the library TWICE — once for iOS (scoped entry with
// podspecPath override so codegen finds the codegenConfig), once for
// Android (unscoped entry so Gradle uses ':react-native-audio-player').
module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
  dependencies: {
    // iOS: keep the scoped name (codegen reads codegenConfig from
    // package.json and needs to match), but override podspecPath so
    // CocoaPods finds the unscoped podspec file.
    '@anojht/react-native-audio-player': {
      root: libRoot,
      platforms: {
        ios: {
          podspecPath: path.join(libRoot, 'react-native-audio-player.podspec'),
        },
        android: null,
      },
    },
    // Android: register under the unscoped name so Gradle's settings
    // plugin creates ':react-native-audio-player' (not ':anojht_...').
    'react-native-audio-player': {
      root: libRoot,
      platforms: {
        ios: null,
        android: {},
      },
    },
  },
};
