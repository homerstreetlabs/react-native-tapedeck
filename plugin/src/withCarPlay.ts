import type { ConfigPlugin } from '@expo/config-plugins';
import { withEntitlementsPlist, withInfoPlist } from '@expo/config-plugins';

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
};

const CARPLAY_ROLE = 'CPTemplateApplicationSceneSessionRoleApplication';
const WINDOW_ROLE = 'UIWindowSceneSessionRoleApplication';
const CARPLAY_ENTITLEMENT = 'com.apple.developer.carplay-audio';

export const withCarPlay: ConfigPlugin<CarPlayProps> = (config, props) => {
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
