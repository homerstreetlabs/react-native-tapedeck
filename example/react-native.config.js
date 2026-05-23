const path = require('path');
const pkg = require('../package.json');

// Strip the npm scope (@org/) from the package name — CocoaPods uses
// the podspec filename (react-native-audio-player.podspec) as the pod
// name, and scoped npm names like @anojht/react-native-audio-player
// confuse the RN CLI → CocoaPods autolinking bridge.
const depName = pkg.name.replace(/^@[^/]+\//, '');

module.exports = {
  project: {
    ios: {
      automaticPodsInstallation: true,
    },
  },
  dependencies: {
    [depName]: {
      root: path.join(__dirname, '..'),
      platforms: {
        ios: {},
        android: {},
      },
    },
  },
};
