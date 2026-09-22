import { scenarios as androidPlayer } from './androidPlayer';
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
  androidPlayer,
  androidService,
  crossPlatform,
]) {
  for (const [name, scenario] of Object.entries(registry)) {
    if (Object.hasOwn(scenarios, name)) {
      throw new Error(`Scenario "${name}" is registered twice`);
    }
    scenarios[name] = scenario;
  }
}
