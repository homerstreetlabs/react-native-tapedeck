const path = require('path');

const libRoot = path.join(__dirname, '..');

// CocoaPods splits scoped npm names on '/', so iOS points at the unscoped
// podspec. Android autolinks the library as
// ':anojht_react-native-audio-player'.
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
      },
    },
  },
};
