import type { ConfigPlugin } from '@expo/config-plugins';
import { withInfoPlist } from '@expo/config-plugins';

export const withBackgroundAudio: ConfigPlugin = (config) =>
  withInfoPlist(config, (cfg) => {
    const existing = (cfg.modResults.UIBackgroundModes as string[]) ?? [];
    if (!existing.includes('audio')) {
      cfg.modResults.UIBackgroundModes = [...existing, 'audio'];
    }
    return cfg;
  });
