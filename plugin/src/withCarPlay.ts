import type { ConfigPlugin } from '@expo/config-plugins';
import {
  IOSConfig,
  withAppDelegate,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
} from '@expo/config-plugins';
import fs from 'fs';
import path from 'path';

export type CarPlayProps = {
  /** UIScene class name. Defaults to `CPTemplateApplicationScene`. */
  sceneClassName?: string;
  /** UIScene configuration name. Defaults to `RNAudioPlayerCarPlayScene`. */
  sceneConfigurationName?: string;
  /**
   * The Swift/Obj-C class implementing `CPTemplateApplicationSceneDelegate`
   * in the host app. Defaults to `RNAudioPlayerCarPlaySceneDelegate`, which
   * is the class shipped by the example app — most apps will want to
   * override this with their own delegate.
   */
  sceneDelegateClassName?: string;
  /**
   * Let CarPlay start the app's JS when it launches the app. Needed by apps
   * that start React Native from their window scene delegate (Expo SDK 58
   * and later): CarPlay connects only its own scene, so without this no JS
   * runs until the app is opened on the phone. Generates
   * `audioPlayerStartJavaScriptForCarPlay` in `AppDelegate.swift` and makes
   * `SceneDelegate.swift` show the window React Native was started in. Does
   * nothing when the project has no `ExpoAppSceneDelegate` subclass.
   * Defaults to `false`.
   */
  autoStartJs?: boolean;
};

const CARPLAY_ROLE = 'CPTemplateApplicationSceneSessionRoleApplication';
const WINDOW_ROLE = 'UIWindowSceneSessionRoleApplication';
const CARPLAY_ENTITLEMENT = 'com.apple.developer.carplay-audio';

const SCENE_DELEGATE_ANCHOR = '// Extension point for config plugins.';
const GENERATED_MARKER =
  '// @generated react-native-audio-player carPlay.autoStartJs';

const APP_DELEGATE_EXTENSION = `
${GENERATED_MARKER}
extension AppDelegate {
  /// Called by react-native-audio-player when CarPlay launched the app, so no
  /// window scene has started React Native. Starts it in a window without a
  /// scene, which SceneDelegate shows once the app is opened on the phone.
  @objc func audioPlayerStartJavaScriptForCarPlay() {
    guard window == nil, let factory = reactNativeFactory else { return }
    let window = UIWindow(frame: UIScreen.main.bounds)
    self.window = window
    SceneDelegate.windowStartedForCarPlay = window
    factory.startReactNative(
      withModuleName: reactNativeFactoryModuleName,
      in: window,
      launchOptions: nil
    )
  }
}
`;

const SCENE_DELEGATE_OVERRIDE = `${GENERATED_MARKER}
  /// The window React Native was started in when CarPlay launched the app.
  static var windowStartedForCarPlay: UIWindow?

  override func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
      let window = SceneDelegate.windowStartedForCarPlay
    else {
      super.scene(scene, willConnectTo: session, options: connectionOptions)
      return
    }
    // React Native is already running: show its window instead of starting a
    // second React tree, and deliver what launched the scene as warm events.
    SceneDelegate.windowStartedForCarPlay = nil
    window.frame = windowScene.coordinateSpace.bounds
    window.windowScene = windowScene
    self.window = window
    window.makeKeyAndVisible()
    if !connectionOptions.urlContexts.isEmpty {
      self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    }
    connectionOptions.userActivities.forEach { self.scene(scene, continue: $0) }
    if let shortcutItem = connectionOptions.shortcutItem {
      self.windowScene(windowScene, performActionFor: shortcutItem) { _ in }
    }
  }`;

function sceneDelegatePath(projectRoot: string): string {
  return path.join(
    IOSConfig.Paths.getSourceRoot(projectRoot),
    'SceneDelegate.swift'
  );
}

/** True when the app starts React Native from an `ExpoAppSceneDelegate`. */
function startsReactNativeFromScene(projectRoot: string): boolean {
  const file = sceneDelegatePath(projectRoot);
  return (
    fs.existsSync(file) &&
    fs.readFileSync(file, 'utf8').includes('ExpoAppSceneDelegate')
  );
}

/**
 * `SceneDelegate.swift` with the override that shows the window React
 * Native was started in for CarPlay. Applying it twice changes nothing.
 */
export function sceneDelegateWithCarPlayStart(contents: string): string {
  if (contents.includes(GENERATED_MARKER)) return contents;
  if (!contents.includes(SCENE_DELEGATE_ANCHOR)) {
    throw new Error(
      'react-native-audio-player: carPlay.autoStartJs could not find the config plugin extension point in SceneDelegate.swift; the Expo template changed.'
    );
  }
  return contents.replace(SCENE_DELEGATE_ANCHOR, SCENE_DELEGATE_OVERRIDE);
}

/**
 * `AppDelegate.swift` with `audioPlayerStartJavaScriptForCarPlay` added.
 * Applying it twice changes nothing.
 */
export function appDelegateWithCarPlayStart(contents: string): string {
  if (contents.includes(GENERATED_MARKER)) return contents;
  return contents + APP_DELEGATE_EXTENSION;
}

const withCarPlayAutoStartJs: ConfigPlugin = (config) => {
  config = withDangerousMod(config, [
    'ios',
    async (cfg) => {
      const projectRoot = cfg.modRequest.projectRoot;
      if (!startsReactNativeFromScene(projectRoot)) return cfg;
      const file = sceneDelegatePath(projectRoot);
      const contents = fs.readFileSync(file, 'utf8');
      const next = sceneDelegateWithCarPlayStart(contents);
      if (next !== contents) fs.writeFileSync(file, next);
      return cfg;
    },
  ]);

  return withAppDelegate(config, (cfg) => {
    if (!startsReactNativeFromScene(cfg.modRequest.projectRoot)) return cfg;
    if (cfg.modResults.language !== 'swift') {
      throw new Error(
        'react-native-audio-player: carPlay.autoStartJs needs a Swift AppDelegate.'
      );
    }
    cfg.modResults.contents = appDelegateWithCarPlayStart(
      cfg.modResults.contents
    );
    return cfg;
  });
};

export const withCarPlay: ConfigPlugin<CarPlayProps> = (config, props) => {
  if (props.autoStartJs) {
    config = withCarPlayAutoStartJs(config);
  }

  // Add the CarPlay audio entitlement so the app appears in the
  // CarPlay dashboard. Without it the simulator (and real CarPlay)
  // won't list the app even if the scene manifest is present.
  config = withEntitlementsPlist(config, (cfg) => {
    cfg.modResults[CARPLAY_ENTITLEMENT] = true;
    return cfg;
  });

  config = withInfoPlist(config, (cfg) => {
    const sceneClassName = props.sceneClassName ?? 'CPTemplateApplicationScene';
    const sceneConfigurationName =
      props.sceneConfigurationName ?? 'RNAudioPlayerCarPlayScene';
    const sceneDelegateClassName =
      props.sceneDelegateClassName ?? 'RNAudioPlayerCarPlaySceneDelegate';

    const manifest =
      (cfg.modResults.UIApplicationSceneManifest as
        | Record<string, unknown>
        | undefined) ?? {};
    const sceneConfigurations =
      (manifest.UISceneConfigurations as Record<string, unknown> | undefined) ??
      {};

    // CarPlay scene entry.
    const carPlayEntries =
      (sceneConfigurations[CARPLAY_ROLE] as
        | Array<Record<string, string>>
        | undefined) ?? [];

    const alreadyPresent = carPlayEntries.some(
      (entry) => entry.UISceneConfigurationName === sceneConfigurationName
    );

    const nextCarPlayEntries = alreadyPresent
      ? carPlayEntries
      : [
          ...carPlayEntries,
          {
            UISceneClassName: sceneClassName,
            UISceneConfigurationName: sceneConfigurationName,
            UISceneDelegateClassName: sceneDelegateClassName,
          },
        ];

    // Default window scene — required once UIApplicationSceneManifest
    // exists, otherwise iOS won't create the app's main window (black
    // screen). The delegate class points at
    // RNAudioPlayerWindowSceneDelegate (shipped by the library in
    // ios/Components/WindowScene/) which bridges RN's legacy
    // UIWindow lifecycle with the modern UIScene lifecycle: it grabs
    // the UIWindow that AppDelegate already created in
    // didFinishLaunchingWithOptions and connects it to the UIWindowScene.
    // The module prefix 'react_native_audio_player' matches the pod
    // name with hyphens converted to underscores (CocoaPods convention).
    const windowEntries = (sceneConfigurations[WINDOW_ROLE] as
      | Array<Record<string, string>>
      | undefined) ?? [
      {
        UISceneClassName: 'UIWindowScene',
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName:
          'react_native_audio_player.RNAudioPlayerWindowSceneDelegate',
      },
    ];

    const nextManifest: Record<string, unknown> = {
      ...manifest,
      // Default to false — CarPlay is a separate scene role, not a
      // "multiple window" feature. The flag controls iPad multi-window.
      UIApplicationSupportsMultipleScenes:
        manifest.UIApplicationSupportsMultipleScenes ?? false,
      UISceneConfigurations: {
        ...sceneConfigurations,
        [WINDOW_ROLE]: windowEntries,
        [CARPLAY_ROLE]: nextCarPlayEntries,
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cfg.modResults.UIApplicationSceneManifest = nextManifest as any;
    return cfg;
  });

  return config;
};
