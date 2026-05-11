// Modified 2026-05-11 for react-native-audio-player: D1b — the
// `BrowseResolver` signature gained an optional second `query` argument,
// so the D2a regression test's expectation now asserts both positional
// args explicitly.
/**
 * Tests for the JS-side `setCarPlayTabs` API (D2a — CarPlay foundation)
 * and the D2b polish layer (per-tab search opt-in, `search:<query>`
 * resolver round-trip).
 *
 * The native side is mocked. Contract under test:
 *
 *   - `setCarPlayTabs([])` and `setCarPlayTabs([{ id, title }])` round-trip
 *     through to `NativeTrackPlayer.setCarPlayTabs(...)` on iOS.
 *   - On Android the method rejects with a clear error before reaching
 *     the bridge.
 *   - Argument validation rejects malformed input (non-array, missing
 *     `id`, missing `title`, non-string `iconAsset`, non-boolean
 *     `searchTemplate`, duplicate `id`).
 *   - D2b: `searchTemplate: true` survives serialization to the native
 *     bridge alongside the existing `id` / `title` / `iconAsset` fields.
 *   - D2b: when the native bridge fires `BrowseChildrenRequested` with
 *     `parentId = "search:<query>"`, the resolver receives the
 *     `"search:<query>"` shape verbatim (i.e. the JS layer does not
 *     unwrap the prefix — the consumer's resolver does, sharing the
 *     branch with Android Auto D1b).
 *   - Existing browse-tree round-trip still works after the iOS native
 *     stubs are replaced — re-uses the same harness as the D1a test
 *     to verify the iOS path doesn't break the resolver-wrapper.
 */

type Listener = (payload: unknown) => void;

const mockNativeCalls: { name: string; args: unknown[] }[] = [];

jest.mock('react-native', () => {
  const listeners = new Map<string, Set<Listener>>();
  const addListener = (event: string, listener: Listener) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(listener);
    return {
      remove: () => listeners.get(event)?.delete(listener),
    };
  };
  const mod = {
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Platform: { OS: 'ios' as 'ios' | 'android' | 'web' },
    // Public surface migrated to `DeviceEventEmitter` in A.1.c.
    DeviceEventEmitter: { addListener },
    // Kept for any indirect imports; the test no longer subscribes through it.
    NativeEventEmitter: jest.fn().mockImplementation(() => ({ addListener })),
    // Expose the listener map for tests to fire events into without
    // having to mock the emitter from outside.
    __getMockListeners: () => listeners,
  };
  return mod;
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

import { Platform } from 'react-native';

import { Event } from '../constants/Event';
import type { BrowseNode, CarPlayTab } from '../interfaces/Browse';
import { setBrowseTree, setCarPlayTabs } from '../trackPlayer';

function findCall(name: string) {
  return mockNativeCalls.filter((c) => c.name === name);
}

function setPlatformOS(os: 'ios' | 'android' | 'web') {
  // The mock factory exposes Platform as a plain object — direct
  // assignment is fine and avoids the TDZ trap of `let` references in
  // hoisted `jest.mock` factories.
  (Platform as unknown as { OS: string }).OS = os;
}

function getMockListeners(): Map<string, Set<Listener>> {
  return (
    require('react-native') as unknown as {
      __getMockListeners: () => Map<string, Set<Listener>>;
    }
  ).__getMockListeners();
}

beforeEach(() => {
  getMockListeners().clear();
  mockNativeCalls.length = 0;
  setPlatformOS('ios');
});

describe('setCarPlayTabs', () => {
  it('forwards a non-empty tab array to native on iOS', async () => {
    const tabs: CarPlayTab[] = [
      { id: 'cat-news', title: 'News' },
      { id: 'cat-music', title: 'Music', iconAsset: 'tab_music' },
    ];
    await setCarPlayTabs(tabs);
    const calls = findCall('setCarPlayTabs');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toEqual([
      {
        id: 'cat-news',
        title: 'News',
        iconAsset: undefined,
        searchTemplate: undefined,
      },
      {
        id: 'cat-music',
        title: 'Music',
        iconAsset: 'tab_music',
        searchTemplate: undefined,
      },
    ]);
  });

  it('threads `searchTemplate: true` through to native (D2b)', async () => {
    const tabs: CarPlayTab[] = [
      { id: 'cat-search', title: 'Search', searchTemplate: true },
      { id: 'cat-library', title: 'Library', searchTemplate: false },
    ];
    await setCarPlayTabs(tabs);
    const calls = findCall('setCarPlayTabs');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toEqual([
      {
        id: 'cat-search',
        title: 'Search',
        iconAsset: undefined,
        searchTemplate: true,
      },
      {
        id: 'cat-library',
        title: 'Library',
        iconAsset: undefined,
        searchTemplate: false,
      },
    ]);
  });

  it('forwards an empty array (single-list fallback)', async () => {
    await setCarPlayTabs([]);
    const calls = findCall('setCarPlayTabs');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toEqual([]);
  });

  it('rejects on Android without crossing the bridge', async () => {
    setPlatformOS('android');
    await expect(setCarPlayTabs([{ id: 'a', title: 'A' }])).rejects.toThrow(
      /Not supported/
    );
    expect(findCall('setCarPlayTabs')).toHaveLength(0);
  });

  it.each<[string, unknown]>([
    ['non-array', null],
    ['non-array (object)', { id: 'a', title: 'A' }],
    ['missing id', [{ title: 'A' } as unknown]],
    ['empty id', [{ id: '', title: 'A' }]],
    ['missing title', [{ id: 'a' } as unknown]],
    ['empty title', [{ id: 'a', title: '' }]],
    ['empty iconAsset', [{ id: 'a', title: 'A', iconAsset: '' }]],
    [
      'non-string iconAsset',
      [{ id: 'a', title: 'A', iconAsset: 123 as unknown }],
    ],
    [
      'non-boolean searchTemplate (D2b)',
      [{ id: 'a', title: 'A', searchTemplate: 'yes' as unknown }],
    ],
    [
      'non-boolean searchTemplate — number (D2b)',
      [{ id: 'a', title: 'A', searchTemplate: 1 as unknown }],
    ],
    [
      'duplicate id',
      [
        { id: 'dup', title: 'A' },
        { id: 'dup', title: 'B' },
      ],
    ],
  ])('rejects malformed input: %s', async (_label, input) => {
    await expect(
      setCarPlayTabs(input as unknown as CarPlayTab[])
    ).rejects.toThrow();
    expect(findCall('setCarPlayTabs')).toHaveLength(0);
  });
});

// -----------------------------------------------------------------------
// D1a regression: the iOS `setBrowseTree` stub has been replaced with a
// real CarPlay-bridge call. Verify the JS-side resolver-wrapper still
// round-trips identically — `setBrowseTree(rootId, resolver)` →
// `BrowseChildrenRequested` event → `provideBrowseChildren(requestId,
// children)` — regardless of the iOS native implementation. This test
// simulates running on iOS to exercise the same code path D1a's tests
// covered, ensuring D2a's native-side rewiring didn't break anything.
// -----------------------------------------------------------------------
describe('setBrowseTree round-trip on iOS (D2a regression)', () => {
  it('still dispatches resolver replies via provideBrowseChildren', async () => {
    setPlatformOS('ios');
    const node: BrowseNode = {
      id: 'leaf',
      title: 'Leaf',
      playable: true,
      browsable: false,
    };
    const resolver = jest.fn(async () => [node]);
    await setBrowseTree('root', resolver);
    expect(findCall('setBrowseTree')[0]?.args).toEqual(['root']);
    const set = getMockListeners().get(Event.BrowseChildrenRequested);
    expect(set?.size).toBe(1);
    // Simulate the iOS bridge firing a BrowseChildrenRequested event for
    // the root; the resolver-wrapper should reply via provideBrowseChildren.
    for (const l of set!) l({ parentId: 'root', requestId: 7 });
    await new Promise((r) => setImmediate(r));
    // D1b: resolver signature is `(parentId, query?)` — non-search
    // requests get `undefined` as the second arg.
    expect(resolver).toHaveBeenCalledWith('root', undefined);
    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toBe(7);
    expect(calls[0]!.args[1]).toEqual([
      {
        id: 'leaf',
        title: 'Leaf',
        subtitle: undefined,
        iconUrl: undefined,
        playable: true,
        browsable: false,
      },
    ]);
  });
});

// -----------------------------------------------------------------------
// D2b — search parentId round-trip. The native CarPlay scene delegate
// pumps typed search queries through the existing
// `BrowseChildrenRequested` event with `parentId = "search:<query>"`.
// The JS-side resolver-wrapper should pass that synthetic parentId
// through to the consumer-supplied resolver verbatim — the consumer
// decides whether to strip the prefix and run a search, sharing the
// branch with Android Auto's D1b path.
// -----------------------------------------------------------------------
describe('CarPlay search parentId round-trip (D2b)', () => {
  it('passes "search:<query>" through to the resolver unchanged', async () => {
    setPlatformOS('ios');
    const resolver = jest.fn(
      async (parentId: string): Promise<BrowseNode[]> => {
        if (parentId.startsWith('search:')) {
          const query = parentId.slice('search:'.length);
          return [
            {
              id: `result:${query}`,
              title: `Result for ${query}`,
              playable: true,
              browsable: false,
            },
          ];
        }
        return [];
      }
    );
    await setBrowseTree('root', resolver);
    const set = getMockListeners().get(Event.BrowseChildrenRequested);
    expect(set?.size).toBe(1);
    for (const l of set!) l({ parentId: 'search:jazz', requestId: 42 });
    await new Promise((r) => setImmediate(r));
    // D1b: resolver also receives the decoded query as a second arg.
    expect(resolver).toHaveBeenCalledWith('search:jazz', 'jazz');
    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toBe(42);
    expect(calls[0]!.args[1]).toEqual([
      {
        id: 'result:jazz',
        title: 'Result for jazz',
        subtitle: undefined,
        iconUrl: undefined,
        playable: true,
        browsable: false,
      },
    ]);
  });

  it('handles an empty search-result list without hanging', async () => {
    setPlatformOS('ios');
    const resolver = jest.fn(
      async (_parentId: string): Promise<BrowseNode[]> => []
    );
    await setBrowseTree('root', resolver);
    const set = getMockListeners().get(Event.BrowseChildrenRequested);
    for (const l of set!) l({ parentId: 'search:nothing', requestId: 99 });
    await new Promise((r) => setImmediate(r));
    expect(resolver).toHaveBeenCalledWith('search:nothing', 'nothing');
    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toBe(99);
    expect(calls[0]!.args[1]).toEqual([]);
  });
});
