import type { ConfigPlugin } from '@expo/config-plugins';
import { createRunOncePlugin } from '@expo/config-plugins';

import { withBackgroundAudio } from './withBackgroundAudio';
import { withCarPlay, type CarPlayProps } from './withCarPlay';
import { withAndroidCast, type AndroidCastProps } from './withAndroidCast';
import { withAndroidAuto, type AndroidAutoProps } from './withAndroidAuto';
import { withNetworkPermissions } from './withNetworkPermissions';

const pkg = require('../../package.json') as { name: string; version: string };

export type RNAudioPlayerPluginProps = {
  /**
   * Add `audio` to iOS `UIBackgroundModes` so playback continues when the
   * app is backgrounded or the screen is locked. Defaults to `true` —
   * background playback is the main reason to install this library.
   */
  iosBackgroundAudio?: boolean;

  /**
   * Wire CarPlay scene support on iOS. Pass `true` for sensible defaults
   * (delegate class `RNAudioPlayerCarPlaySceneDelegate`), or an object to
   * override the scene class/configuration/delegate names. Set `false`
   * (default) to leave the Info.plist untouched.
   *
   * Host apps using CarPlay must also add the `com.apple.developer.carplay-audio`
   * entitlement to their iOS provisioning profile — this plugin cannot do
   * that for you.
   */
  carPlay?: boolean | CarPlayProps;

  /**
   * Add the Google Cast `OPTIONS_PROVIDER_CLASS_NAME` meta-data to
   * `AndroidManifest.xml` and enable the Cast Gradle property. Pass an
   * object to point at a custom `CastOptionsProvider` (advanced); pass
   * `true` to use the bundled `com.anojht.audioplayer.cast.CastOptionsProviderImpl`.
   * Defaults to `false` so apps don't pay the Cast SDK cost unless they
   * opt in.
   */
  androidCast?: boolean | AndroidCastProps;

  /**
   * Android Auto support. The library's manifest already declares the
   * MediaBrowserService and `automotive_app_desc` metadata; this option
   * exists so you can disable it (`false`) if you're shipping your own
   * automotive integration. Defaults to `true` — the library wins
   * manifest-merging unless you tell it otherwise.
   */
  androidAuto?: boolean | AndroidAutoProps;
};

const withRNAudioPlayer: ConfigPlugin<RNAudioPlayerPluginProps | void> = (
  config,
  props
) => {
  const opts: RNAudioPlayerPluginProps = props ?? {};

  if (opts.iosBackgroundAudio !== false) {
    config = withBackgroundAudio(config);
  }

  if (opts.carPlay) {
    config = withCarPlay(config, opts.carPlay === true ? {} : opts.carPlay);
  }

  if (opts.androidCast) {
    config = withAndroidCast(
      config,
      opts.androidCast === true ? {} : opts.androidCast
    );
  }

  if (opts.androidAuto !== false) {
    config = withAndroidAuto(
      config,
      opts.androidAuto === true || opts.androidAuto === undefined
        ? {}
        : opts.androidAuto
    );
  }

  // Add iOS network-permission entries for AirPlay and Cast discovery.
  // Always add NSLocalNetworkUsageDescription (needed for AirPlay);
  // only add the Chromecast Bonjour service when Cast is enabled.
  if (opts.iosBackgroundAudio !== false || opts.carPlay) {
    config = withNetworkPermissions(config, {
      addCastBonjourService: !!opts.androidCast,
    });
  }

  return config;
};

export default createRunOncePlugin(withRNAudioPlayer, pkg.name, pkg.version);
