import type { ConfigPlugin } from '@expo/config-plugins';
import {
  withAndroidManifest,
  withGradleProperties,
  AndroidConfig,
} from '@expo/config-plugins';

export type AndroidCastProps = {
  /**
   * Fully-qualified class name of your `CastOptionsProvider`
   * implementation. Defaults to the impl bundled with this library:
   * `com.doublesymmetry.trackplayer.cast.CastOptionsProviderImpl`.
   * Most production apps will want to ship their own provider so they
   * can customise the receiver app id, supported media types, etc.
   */
  optionsProviderClassName?: string;
};

const META =
  'com.google.android.gms.cast.framework.OPTIONS_PROVIDER_CLASS_NAME';
const GRADLE_PROP = 'react_native_audio_player_enable_cast';

export const withAndroidCast: ConfigPlugin<AndroidCastProps> = (
  config,
  props
) => {
  const optionsProviderClassName =
    props.optionsProviderClassName ??
    'com.doublesymmetry.trackplayer.cast.CastOptionsProviderImpl';

  config = withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
      cfg.modResults
    );
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      app,
      META,
      optionsProviderClassName
    );
    return cfg;
  });

  config = withGradleProperties(config, (cfg) => {
    const existingIdx = cfg.modResults.findIndex(
      (item) => item.type === 'property' && item.key === GRADLE_PROP
    );
    if (existingIdx >= 0) {
      cfg.modResults.splice(existingIdx, 1);
    }
    cfg.modResults.push({ type: 'property', key: GRADLE_PROP, value: 'true' });
    return cfg;
  });

  return config;
};
