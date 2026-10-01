/**
 * Car browse robustness: wire shape, refresh event, persisted browse
 * configuration, request timeouts and in-place CarPlay updates.
 *
 * JS behaviour is exercised against a mocked native module. Native
 * behaviour (Kotlin / Objective-C) cannot run under jest, so those parts
 * are pinned by reading the source text, following the convention used by
 * the other native-facing tests in this directory.
 */
import fs from 'fs';
import path from 'path';

type Listener = (payload: unknown) => void;

const mockListeners = new Map<string, Set<Listener>>();
const mockNativeCalls: { name: string; args: unknown[] }[] = [];

jest.mock('react-native', () => {
  const addListener = (event: string, listener: Listener) => {
    if (!mockListeners.has(event)) mockListeners.set(event, new Set());
    mockListeners.get(event)!.add(listener);
    return {
      remove: () => mockListeners.get(event)?.delete(listener),
    };
  };
  return {
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Platform: { OS: 'ios' },
    DeviceEventEmitter: { addListener },
    NativeEventEmitter: jest.fn().mockImplementation(() => ({ addListener })),
  };
});

jest.mock('../NativeTrackPlayer', () => ({
  __esModule: true,
  default: new Proxy(
    {},
    {
      get(_target, prop: string) {
        return (...args: unknown[]) => {
          mockNativeCalls.push({ name: prop, args });
          if (prop === 'provideBrowseChildren') return undefined;
          return Promise.resolve();
        };
      },
    }
  ),
  Constants: {},
}));

jest.mock('../resolveAssetSource', () => ({
  __esModule: true,
  default: () => null,
}));

import { Event } from '../constants/Event';
import type { BrowseNode } from '../interfaces/Browse';
import type {
  BrowseRefreshRequestedEvent,
  EventPayloadByEvent,
} from '../interfaces/events';
import { addEventListener, setBrowseTree } from '../trackPlayer';

const read = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

const flush = () => new Promise((r) => setImmediate(r));

function fireBrowseRequest(parentId: string, requestId: number) {
  const set = mockListeners.get(Event.BrowseChildrenRequested);
  if (!set) throw new Error('no listener registered');
  for (const l of set) l({ parentId, requestId });
}

function findCall(name: string) {
  return mockNativeCalls.filter((c) => c.name === name);
}

beforeEach(() => {
  mockListeners.clear();
  mockNativeCalls.length = 0;
});

describe('browse wire shape', () => {
  it('forwards node extras so CarPlay can hand them to RemotePlayId', async () => {
    const resolver = jest.fn(
      async (): Promise<BrowseNode[]> => [
        {
          id: 'ep-1',
          title: 'Episode',
          playable: true,
          browsable: false,
          extras: { source: 'recent', position: 3, tags: ['a', 'b'] },
        },
      ]
    );
    await setBrowseTree('root', resolver);
    fireBrowseRequest('root', 1);
    await flush();

    const [call] = findCall('provideBrowseChildren');
    expect(call!.args[1]).toEqual([
      {
        id: 'ep-1',
        title: 'Episode',
        subtitle: undefined,
        iconUrl: undefined,
        playable: true,
        browsable: false,
        extras: { source: 'recent', position: 3, tags: ['a', 'b'] },
      },
    ]);
    // The wire payload must stay JSON-serialisable so native can persist it.
    expect(JSON.parse(JSON.stringify(call!.args[1]))).toEqual([
      {
        id: 'ep-1',
        title: 'Episode',
        playable: true,
        browsable: false,
        extras: { source: 'recent', position: 3, tags: ['a', 'b'] },
      },
    ]);
  });

  it('omits extras when absent or not a plain object', async () => {
    const resolver = jest.fn(
      async () =>
        [
          { id: 'a', title: 'A', playable: true, browsable: false },
          {
            id: 'b',
            title: 'B',
            playable: true,
            browsable: false,
            extras: ['not', 'an', 'object'],
          },
        ] as unknown as BrowseNode[]
    );
    await setBrowseTree('root', resolver);
    fireBrowseRequest('root', 2);
    await flush();

    const wire = findCall('provideBrowseChildren')[0]!.args[1] as Record<
      string,
      unknown
    >[];
    expect(wire).toHaveLength(2);
    expect('extras' in wire[0]!).toBe(false);
    expect('extras' in wire[1]!).toBe(false);
  });

  it('reads extras from the wire node in the CarPlay scene delegate', () => {
    const src = read(
      'ios',
      'Components',
      'CarPlay',
      'RNAudioPlayerCarPlaySceneDelegate.m'
    );
    expect(src).toContain('node[@"extras"]');
  });

  it('documents the actual native caching behaviour on setBrowseTree', () => {
    const src = read('src', 'trackPlayer.ts');
    expect(src).not.toMatch(/no-op until D2/);
    expect(src).toMatch(/iOS asks\s+\* the resolver every time/);
  });
});

const ktPath = (...parts: string[]) =>
  read(
    'android',
    'src',
    'main',
    'java',
    'com',
    'anojht',
    'audioplayer',
    ...parts
  );
const carPlayPath = (file: string) =>
  read('ios', 'Components', 'CarPlay', file);

describe('BrowseRefreshRequested event', () => {
  it('is a public event with a typed payload', () => {
    expect(Event.BrowseRefreshRequested).toBe('browse-refresh-requested');
    const payload: EventPayloadByEvent[Event.BrowseRefreshRequested] = {
      platform: 'android',
      package: 'com.google.android.projection.gearhead',
    };
    const ios: BrowseRefreshRequestedEvent = { platform: 'ios' };
    expect(payload.platform).toBe('android');
    expect(ios.package).toBeUndefined();
  });

  it('reaches listeners registered with addEventListener', () => {
    const handler = jest.fn();
    addEventListener(Event.BrowseRefreshRequested, handler);
    const set = mockListeners.get(Event.BrowseRefreshRequested);
    expect(set?.size).toBe(1);
    for (const l of set!) l({ platform: 'ios' });
    expect(handler).toHaveBeenCalledWith({ platform: 'ios' });
  });

  it('is emitted by the Android browser service from onGetRoot, debounced per package', () => {
    const kt = ktPath('auto', 'RNAudioPlayerBrowserService.kt');
    const onGetRoot = kt.slice(kt.indexOf('override fun onGetRoot('));
    expect(onGetRoot.indexOf('emitBrowseRefreshRequested(')).toBeGreaterThan(
      -1
    );
    expect(onGetRoot.indexOf('emitBrowseRefreshRequested(')).toBeLessThan(
      onGetRoot.indexOf('return null')
    );
    expect(kt).toContain('MusicEvents.BROWSE_REFRESH_REQUESTED');
    expect(kt).toContain('putString("platform", "android")');
    expect(kt).toContain('putString("package", clientPackageName)');
    expect(kt).toMatch(/REFRESH_DEBOUNCE_MS/);
    expect(ktPath('module', 'MusicEvents.kt')).toContain(
      'BROWSE_REFRESH_REQUESTED = "browse-refresh-requested"'
    );
  });

  it('is emitted once per CarPlay connection on iOS', () => {
    const bridge = carPlayPath('RNAudioPlayerCarPlayBridge.m');
    const header = carPlayPath('RNAudioPlayerCarPlayBridge.h');
    const scene = carPlayPath('RNAudioPlayerCarPlaySceneDelegate.m');
    expect(header).toContain('- (void)notifyCarPlayConnected;');
    expect(header).toContain('- (void)notifyCarPlayDisconnected;');
    expect(bridge).toContain('@"browse-refresh-requested"');
    expect(bridge).toContain('@{ @"platform": @"ios" }');
    expect(bridge).toContain('refreshEmittedForConnection');
    const didConnect = scene.slice(
      scene.indexOf('didConnectInterfaceController:(CPInterfaceController'),
      scene.indexOf('didDisconnectInterfaceController:(CPInterfaceController')
    );
    expect(didConnect).toContain('[bridge notifyCarPlayConnected]');
    expect(read('ios', 'TrackPlayer.swift')).toContain(
      'events.append("browse-refresh-requested")'
    );
  });
});
