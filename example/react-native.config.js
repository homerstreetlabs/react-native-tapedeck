// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
const path = require('path');

const libRoot = path.join(__dirname, '..');

// CocoaPods splits scoped npm names on '/', so iOS points at the unscoped
// podspec. Android autolinks the library as
// ':react-native-tapedeck'.
module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
  dependencies: {
    'react-native-tapedeck': {
      root: libRoot,
      platforms: {
        ios: {
          podspecPath: path.join(libRoot, 'react-native-tapedeck.podspec'),
        },
      },
    },
  },
};
