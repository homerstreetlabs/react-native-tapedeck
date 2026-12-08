import {
  appDelegateWithCarPlayStart,
  sceneDelegateWithCarPlayStart,
} from '../../plugin/src/withCarPlay';

// SceneDelegate.swift as the Expo SDK 58 template generates it.
const EXPO_SCENE_DELEGATE = `internal import Expo

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  // Extension point for config plugins.
}
`;

const APP_DELEGATE = `internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?
}
`;

describe('carPlay.autoStartJs generated Swift', () => {
  it('overrides scene(_:willConnectTo:options:) in the Expo SceneDelegate', () => {
    expect(
      sceneDelegateWithCarPlayStart(EXPO_SCENE_DELEGATE)
    ).toMatchSnapshot();
  });

  it('adds audioPlayerStartJavaScriptForCarPlay to the AppDelegate', () => {
    expect(appDelegateWithCarPlayStart(APP_DELEGATE)).toMatchSnapshot();
  });

  it('leaves files it already changed as they are', () => {
    const scene = sceneDelegateWithCarPlayStart(EXPO_SCENE_DELEGATE);
    expect(sceneDelegateWithCarPlayStart(scene)).toBe(scene);
    const app = appDelegateWithCarPlayStart(APP_DELEGATE);
    expect(appDelegateWithCarPlayStart(app)).toBe(app);
  });

  it('fails the prebuild when SceneDelegate.swift has no extension point', () => {
    const withoutAnchor = EXPO_SCENE_DELEGATE.replace(
      '  // Extension point for config plugins.\n',
      ''
    );
    expect(() => sceneDelegateWithCarPlayStart(withoutAnchor)).toThrow(
      'could not find the config plugin extension point'
    );
  });
});
