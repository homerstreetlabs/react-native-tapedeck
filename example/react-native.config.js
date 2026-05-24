const path = require('path');

// The RN CLI auto-discovers the root package by its scoped npm name
// (@anojht/react-native-audio-player) via codegenConfig in package.json.
// CocoaPods can't handle scoped names (splits on '/').
//
// Fix: disable the auto-discovered scoped entry and register under the
// unscoped pod name that matches the podspec filename.
module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
  dependencies: {
    '@anojht/react-native-audio-player': {
      root: path.join(__dirname, '..'),
      platforms: {
        ios: {
          podspecPath: path.join(__dirname, '..', 'react-native-audio-player.podspec'),
        },
        android: {},
      },
    },
  },
};
