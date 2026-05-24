// Root react-native.config.js — tells the RN CLI autolinking how to
// resolve this scoped npm package to its unscoped podspec.
//
// Without this, the CLI auto-discovers @anojht/react-native-audio-player
// from codegenConfig in package.json and passes the scoped name to
// CocoaPods, which splits on '/' and fails with "No podspec found
// for @anojht". This config maps the pod name to the actual podspec.
module.exports = {
  dependency: {
    platforms: {
      ios: {
        podName: 'react-native-audio-player',
        podspecPath: __dirname + '/react-native-audio-player.podspec',
      },
      android: {
        sourceDir: __dirname + '/android',
        libraryName: 'react-native-audio-player',
        packageImportPath: 'import com.anojht.audioplayer.TrackPlayerPackage;',
        packageInstance: 'new TrackPlayerPackage()',
      },
    },
  },
};
