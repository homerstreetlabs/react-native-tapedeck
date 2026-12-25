import { scenarios as androidCalls } from './androidCalls';
import { scenarios as androidPlayer } from './androidPlayer';
import { scenarios as androidRemote } from './androidRemote';
import { scenarios as androidService } from './androidService';
import { scenarios as crossPlatform } from './crossPlatform';
import { scenarios as harness } from './harness';
import { scenarios as iosCacheAndBrowse } from './iosCacheAndBrowse';
import { scenarios as iosCachePlayback } from './iosCachePlayback';
import { scenarios as iosLockScreen } from './iosLockScreen';
import { scenarios as iosPlayer } from './iosPlayer';
import { scenarios as iosRemoteCommands } from './iosRemoteCommands';
import { scenarios as streamsAndCache } from './streamsAndCache';
import { scenarios as trackEvents } from './trackEvents';
import type { Scenario } from './types';

export const scenarios: Record<string, Scenario> = {};

for (const registry of [
  harness,
  iosPlayer,
  iosLockScreen,
  iosRemoteCommands,
  iosCacheAndBrowse,
  iosCachePlayback,
  androidPlayer,
  androidService,
  androidRemote,
  crossPlatform,
  trackEvents,
  androidCalls,
  streamsAndCache,
]) {
  for (const [name, scenario] of Object.entries(registry)) {
    if (Object.hasOwn(scenarios, name)) {
      throw new Error(`Scenario "${name}" is registered twice`);
    }
    scenarios[name] = scenario;
  }
}
