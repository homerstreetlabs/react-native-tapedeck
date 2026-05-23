// Root-level react-native.config.js for the library.
//
// The RN CLI's autolinking discovers packages by their package.json
// `name` field. When that name is scoped (@anojht/react-native-audio-player),
// CocoaPods receives the scoped name and tries to find a pod named
// "@anojht" — which doesn't exist. The podspec is unscoped:
// react-native-audio-player.podspec.
//
// This config tells the CLI the correct dependency metadata so
// autolinking works with the scoped npm name.
module.exports = {
  dependency: {
    platforms: {
      ios: {
        podspecPath: __dirname + '/react-native-audio-player.podspec',
      },
      android: {
        sourceDir: __dirname + '/android',
        packageImportPath: 'import com.anojht.audioplayer.TrackPlayerPackage;',
        packageInstance: 'new TrackPlayerPackage()',
      },
    },
  },
};
