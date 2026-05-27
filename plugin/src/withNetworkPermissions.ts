import type { ConfigPlugin } from '@expo/config-plugins';
import { withInfoPlist } from '@expo/config-plugins';

/**
 * Add iOS network-permission entries required for AirPlay and Cast
 * device discovery.
 *
 * - `NSLocalNetworkUsageDescription` — required by iOS for the
 *   permission prompt that appears when the app scans the local
 *   network. Without it, AirPlay route discovery silently fails.
 *   Uses nullish-coalesce so a consumer-provided string in their
 *   own `infoPlist` config takes precedence.
 *
 * - `NSBonjourServices` — `_googlecast._tcp` is added when Cast is
 *   enabled so the Cast SDK can discover Chromecast receivers.
 *   Merged into the existing array (Expo Dev Client and other
 *   plugins may add their own entries like `_expo._tcp`).
 */
export const withNetworkPermissions: ConfigPlugin<{
  addCastBonjourService: boolean;
}> = (config, { addCastBonjourService }) =>
  withInfoPlist(config, (cfg) => {
    cfg.modResults.NSLocalNetworkUsageDescription =
      cfg.modResults.NSLocalNetworkUsageDescription ??
      'This app uses your local network to discover and connect to AirPlay speakers and other audio devices.';

    if (addCastBonjourService) {
      const existing = (cfg.modResults.NSBonjourServices as string[]) ?? [];
      if (!existing.includes('_googlecast._tcp')) {
        cfg.modResults.NSBonjourServices = [...existing, '_googlecast._tcp'];
      }
    }

    return cfg;
  });
