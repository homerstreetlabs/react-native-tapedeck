// Tells React Native CLI autolinking which podspec and which Android
// package class belong to this library.
module.exports = {
  dependency: {
    platforms: {
      ios: {
        podName: 'react-native-tapedeck',
        podspecPath: __dirname + '/react-native-tapedeck.podspec',
      },
      android: {
        sourceDir: 'android',
        packageImportPath:
          'import com.homerstreetlabs.tapedeck.TrackPlayerPackage;',
        packageInstance: 'new TrackPlayerPackage()',
      },
    },
  },
};
