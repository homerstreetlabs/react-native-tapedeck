import type { ConfigPlugin } from '@expo/config-plugins';
import { withInfoPlist } from '@expo/config-plugins';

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

const ROLE = 'CPTemplateApplicationSceneSessionRoleApplication';

export const withCarPlay: ConfigPlugin<CarPlayProps> = (config, props) =>
  withInfoPlist(config, (cfg) => {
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
    const roleEntries =
      (sceneConfigurations[ROLE] as
        | Array<Record<string, string>>
        | undefined) ?? [];

    const alreadyPresent = roleEntries.some(
      (entry) => entry.UISceneConfigurationName === sceneConfigurationName
    );

    const nextEntries = alreadyPresent
      ? roleEntries
      : [
          ...roleEntries,
          {
            UISceneClassName: sceneClassName,
            UISceneConfigurationName: sceneConfigurationName,
            UISceneDelegateClassName: sceneDelegateClassName,
          },
        ];

    const nextManifest: Record<string, unknown> = {
      ...manifest,
      UIApplicationSupportsMultipleScenes:
        manifest.UIApplicationSupportsMultipleScenes ?? true,
      UISceneConfigurations: {
        ...sceneConfigurations,
        [ROLE]: nextEntries,
      },
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cfg.modResults.UIApplicationSceneManifest = nextManifest as any;
    return cfg;
  });
