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
import { setBrowseTree } from '../trackPlayer';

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
