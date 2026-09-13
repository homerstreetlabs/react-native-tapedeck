import { scenarios as androidService } from './androidService';
import { scenarios as crossPlatform } from './crossPlatform';
import { scenarios as harness } from './harness';
import { scenarios as iosLockScreen } from './iosLockScreen';
import { scenarios as iosPlayer } from './iosPlayer';
import type { Scenario } from './types';

export const scenarios: Record<string, Scenario> = {};

for (const registry of [
  harness,
  iosPlayer,
  iosLockScreen,
  androidService,
  crossPlatform,
]) {
  for (const [name, scenario] of Object.entries(registry)) {
    if (name in scenarios) {
      throw new Error(`Scenario "${name}" is registered twice`);
    }
    scenarios[name] = scenario;
  }
}
