import type { ConfigPlugin } from '@expo/config-plugins';
import {
  withAndroidManifest,
  AndroidConfig,
  withDangerousMod,
} from '@expo/config-plugins';
import fs from 'fs';
import path from 'path';

export type AndroidAutoProps = {
  /**
   * Override the automotive description XML resource name (defaults to
   * `automotive_app_desc`). The library ships its own resource with the
   * same name; only override if you're providing a custom resource and
   * have disabled the bundled one via manifest-merging tools.
   */
  automotiveAppDescResource?: string;
  /**
   * Let Android Auto start the app's JS on a cold start. When the system
   * killed the app and Android Auto binds the browser service, the library
   * binds the playback service and runs the headless task registered with
   * `registerPlaybackService`, so it can call `setupPlayer()` and
   * `setBrowseTree()`. Adds the `com.homerstreetlabs.tapedeck.AUTO_START_JS`
   * application meta-data. Defaults to `false`.
   */
  autoStartJs?: boolean;
};

const AUTO_META = 'com.google.android.gms.car.application';
const AUTO_START_JS_META = 'com.homerstreetlabs.tapedeck.AUTO_START_JS';

const AUTOMOTIVE_DESC_XML = `<?xml version="1.0" encoding="utf-8"?>
<automotiveApp>
    <uses name="media"/>
</automotiveApp>
`;

export const withAndroidAuto: ConfigPlugin<AndroidAutoProps> = (
  config,
  props
) => {
  const resourceName = props.automotiveAppDescResource ?? 'automotive_app_desc';

  config = withAndroidManifest(config, (cfg) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
      cfg.modResults
    );
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      app,
      AUTO_META,
      `@xml/${resourceName}`
    );
    if (props.autoStartJs) {
      AndroidConfig.Manifest.addMetaDataItemToMainApplication(
        app,
        AUTO_START_JS_META,
        'true'
      );
    } else {
      AndroidConfig.Manifest.removeMetaDataItemFromMainApplication(
        app,
        AUTO_START_JS_META
      );
    }
    return cfg;
  });

  // Write res/xml/<resourceName>.xml if the host app doesn't already have it.
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const xmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      const xmlPath = path.join(xmlDir, `${resourceName}.xml`);
      if (!fs.existsSync(xmlPath)) {
        fs.mkdirSync(xmlDir, { recursive: true });
        fs.writeFileSync(xmlPath, AUTOMOTIVE_DESC_XML);
      }
      return cfg;
    },
  ]);

  return config;
};
