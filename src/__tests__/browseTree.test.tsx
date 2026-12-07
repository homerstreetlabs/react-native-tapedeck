// Modified 2026-05-11 for react-native-audio-player: D1b — exercise the
// `"search:"`-prefixed parentId path, the new `query` payload field on the
// `BrowseChildrenRequested` event, and the resolver's second-arg surface.
/**
 * Tests for the JS-side browse-tree wrapper installed by
 * `TrackPlayer.setBrowseTree`.
 *
 * The native side is mocked. The contract under test is:
 *
 *   - `setBrowseTree(rootId, resolver)` calls
 *     `NativeTrackPlayer.setBrowseTree(rootId)`.
 *   - It registers a listener for `Event.BrowseChildrenRequested`.
 *   - When that event fires, the resolver is invoked with the parentId.
 *   - The resolver's result is sent back via
 *     `NativeTrackPlayer.provideBrowseChildren(requestId, items)`.
 *   - `BrowseNode` shape is mapped correctly across the wire (fields
 *     `id`, `title`, `subtitle`, `iconUrl`, `playable`, `browsable` are
 *     preserved; `children` is dropped because it's resolved lazily).
 *   - `clearBrowseTree` removes the listener and calls native clear.
 *   - Resolver errors yield an empty children list (no hang).
 */

type Listener = (payload: unknown) => void;

const mockListeners = new Map<string, Set<Listener>>();
const mockNativeCalls: { name: string; args: unknown[] }[] = [];

// `addEventListener` (and the browse-tree wrapper) routes through
// `DeviceEventEmitter` after A.1.c — keep `NativeEventEmitter` mocked too so
// any incidental imports (e.g. test fixtures) don't blow up, but the listener
// store the test asserts against now lives on `DeviceEventEmitter`.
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
          // setBrowseTree returns a promise; provideBrowseChildren is sync.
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
import { setBrowseTree, clearBrowseTree } from '../trackPlayer';

function fireBrowseRequest(
  parentId: string,
  requestId: number,
  query?: string
) {
  const set = mockListeners.get(Event.BrowseChildrenRequested);
  if (!set) throw new Error('no listener registered');
  for (const l of set)
    l(
      query === undefined
        ? { parentId, requestId }
        : { parentId, requestId, query }
    );
}

function findCall(name: string) {
  return mockNativeCalls.filter((c) => c.name === name);
}

beforeEach(() => {
  mockListeners.clear();
  mockNativeCalls.length = 0;
});

describe('setBrowseTree', () => {
  it('forwards rootId to native and registers a listener', async () => {
    const resolver = jest.fn(async () => [] as BrowseNode[]);
    await setBrowseTree('root', resolver);
    expect(findCall('setBrowseTree')[0]?.args).toEqual(['root']);
    expect(mockListeners.get(Event.BrowseChildrenRequested)?.size).toBe(1);
  });

  it('round-trips resolver output via provideBrowseChildren', async () => {
    const node: BrowseNode = {
      id: 'cat-news',
      title: 'News',
      subtitle: 'Daily updates',
      iconUrl: 'https://example.com/news.png',
      playable: false,
      browsable: true,
    };
    const resolver = jest.fn(async (parentId: string) =>
      parentId === 'root' ? [node] : []
    );
    await setBrowseTree('root', resolver);

    fireBrowseRequest('root', 42);

    // Wait one microtask for the async resolver path.
    await new Promise((r) => setImmediate(r));

    // D1b: resolver signature is `(parentId, query?)` — non-search
    // requests get `undefined` as the second arg.
    expect(resolver).toHaveBeenCalledWith('root', undefined);
    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toBe(42);
    expect(calls[0]!.args[1]).toEqual([
      {
        id: 'cat-news',
        title: 'News',
        subtitle: 'Daily updates',
        iconUrl: 'https://example.com/news.png',
        playable: false,
        browsable: true,
      },
    ]);
  });

  it('drops children field when serializing across the bridge', async () => {
    const child: BrowseNode = {
      id: 'leaf',
      title: 'Leaf',
      playable: true,
      browsable: false,
    };
    const node: BrowseNode = {
      id: 'cat',
      title: 'Cat',
      playable: false,
      browsable: true,
      children: [child],
    };
    const resolver = jest.fn(async () => [node]);
    await setBrowseTree('root', resolver);
    fireBrowseRequest('root', 1);
    await new Promise((r) => setImmediate(r));
    const wireNode = (
      findCall('provideBrowseChildren')[0]!.args[1] as Record<string, unknown>[]
    )[0]!;
    expect(wireNode).not.toHaveProperty('children');
    expect(wireNode.id).toBe('cat');
  });

  it('replies with an empty list when the resolver throws', async () => {
    const resolver = jest.fn(async () => {
      throw new Error('boom');
    });
    await setBrowseTree('root', resolver);
    fireBrowseRequest('root', 7);
    await new Promise((r) => setImmediate(r));
    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[1]).toEqual([]);
  });

  it('sends a message in place of children on iOS', async () => {
    await setBrowseTree('root', async () => ({
      kind: 'empty' as const,
      title: 'Sign in on your iPhone',
      subtitle: 'Open the app to sign in.',
    }));
    fireBrowseRequest('root', 8);
    await new Promise((r) => setImmediate(r));
    expect(findCall('provideBrowseChildren')[0]!.args[1]).toEqual([
      {
        message: {
          kind: 'empty',
          title: 'Sign in on your iPhone',
          subtitle: 'Open the app to sign in.',
        },
      },
    ]);
  });

  it('answers a message with an empty list on Android', async () => {
    const { Platform } = jest.requireMock('react-native');
    Platform.OS = 'android';
    try {
      await setBrowseTree('root', async () => ({
        kind: 'unavailable' as const,
        title: "Couldn't load",
      }));
      fireBrowseRequest('root', 9);
      await new Promise((r) => setImmediate(r));
      expect(findCall('provideBrowseChildren')[0]!.args[1]).toEqual([]);
    } finally {
      Platform.OS = 'ios';
    }
  });

  it('replaces the prior listener when called again', async () => {
    const resolverA = jest.fn(async () => [] as BrowseNode[]);
    const resolverB = jest.fn(async () => [] as BrowseNode[]);
    await setBrowseTree('root', resolverA);
    await setBrowseTree('root2', resolverB);
    fireBrowseRequest('x', 1);
    await new Promise((r) => setImmediate(r));
    expect(resolverA).not.toHaveBeenCalled();
    // D1b: second arg is the optional search query, undefined for static.
    expect(resolverB).toHaveBeenCalledWith('x', undefined);
    expect(mockListeners.get(Event.BrowseChildrenRequested)?.size).toBe(1);
  });
});

describe('clearBrowseTree', () => {
  it('removes the listener and forwards to native', async () => {
    const resolver = jest.fn(async () => [] as BrowseNode[]);
    await setBrowseTree('root', resolver);
    expect(mockListeners.get(Event.BrowseChildrenRequested)?.size).toBe(1);
    await clearBrowseTree();
    expect(mockListeners.get(Event.BrowseChildrenRequested)?.size).toBe(0);
    expect(findCall('clearBrowseTree')).toHaveLength(1);
  });
});

// -----------------------------------------------------------------------
// D1b: Android Auto voice-search hand-off.
//
// The native side encodes a search query as a `"search:" + query` parentId
// and (since D1b) additionally ships the raw query in the event payload.
// The JS wrapper must:
//   1. Forward the parentId + query to the resolver.
//   2. Decode `query` from the parentId prefix when the native side does
//      not include it (forward-compat with older Android builds).
//   3. Reply via `provideBrowseChildren` exactly like the static path.
// -----------------------------------------------------------------------
describe('setBrowseTree (search)', () => {
  it('passes the explicit `query` payload field through to the resolver', async () => {
    const resolver = jest.fn(async (_parentId: string, _query?: string) => [
      {
        id: 'hit-1',
        title: 'Hit One',
        playable: true,
        browsable: false,
      } as BrowseNode,
    ]);
    await setBrowseTree('root', resolver);

    fireBrowseRequest('search:jazz', 10, 'jazz');
    await new Promise((r) => setImmediate(r));

    expect(resolver).toHaveBeenCalledWith('search:jazz', 'jazz');
    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toBe(10);
    expect(calls[0]!.args[1]).toEqual([
      {
        id: 'hit-1',
        title: 'Hit One',
        subtitle: undefined,
        iconUrl: undefined,
        playable: true,
        browsable: false,
      },
    ]);
  });

  it('decodes `query` from a `search:` parentId when not in the payload', async () => {
    const resolver = jest.fn(async (_p: string, _q?: string) => []);
    await setBrowseTree('root', resolver);

    // No `query` field in the payload — wrapper must slice the prefix.
    fireBrowseRequest('search:rock and roll', 11);
    await new Promise((r) => setImmediate(r));

    expect(resolver).toHaveBeenCalledWith(
      'search:rock and roll',
      'rock and roll'
    );
  });

  it('leaves `query` undefined for non-search parentIds', async () => {
    const resolver = jest.fn(async (_p: string, _q?: string) => []);
    await setBrowseTree('root', resolver);

    fireBrowseRequest('cat-news', 12);
    await new Promise((r) => setImmediate(r));

    expect(resolver).toHaveBeenCalledWith('cat-news', undefined);
  });

  it('handles empty-query search (parentId "search:") gracefully', async () => {
    const resolver = jest.fn(async (_p: string, _q?: string) => []);
    await setBrowseTree('root', resolver);

    fireBrowseRequest('search:', 13);
    await new Promise((r) => setImmediate(r));

    // Slicing a bare prefix yields an empty string — exposed verbatim so
    // the resolver can decide whether to short-circuit or do a wildcard.
    expect(resolver).toHaveBeenCalledWith('search:', '');
    // And we still reply with []), so the dashboard's pending result detaches.
    expect(findCall('provideBrowseChildren')).toHaveLength(1);
    expect(findCall('provideBrowseChildren')[0]!.args[1]).toEqual([]);
  });

  it('still replies with [] when a search resolver throws', async () => {
    const resolver = jest.fn(async () => {
      throw new Error('search backend down');
    });
    await setBrowseTree('root', resolver);

    fireBrowseRequest('search:anything', 14, 'anything');
    await new Promise((r) => setImmediate(r));

    const calls = findCall('provideBrowseChildren');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args[0]).toBe(14);
    expect(calls[0]!.args[1]).toEqual([]);
  });
});

// -----------------------------------------------------------------------
// Snapshot test for the wire shape sent to native — this stands in for the
// `BrowseNode -> MediaItem` mapping, since the actual mapping happens in
// Kotlin. The snapshot proves the JS side preserves the fields the Kotlin
// side reads (`id`, `title`, `subtitle`, `iconUrl`, `playable`, `browsable`).
// -----------------------------------------------------------------------
describe('BrowseNode wire-shape snapshot', () => {
  it('matches expected MediaItem-flag mapping inputs', async () => {
    const tree: BrowseNode[] = [
      {
        id: 'browsable-only',
        title: 'Folder',
        playable: false,
        browsable: true,
      },
      {
        id: 'playable-only',
        title: 'Song',
        playable: true,
        browsable: false,
      },
      {
        id: 'both',
        title: 'Hybrid',
        subtitle: 'Plays + browses',
        iconUrl: 'https://example.com/x.png',
        playable: true,
        browsable: true,
      },
    ];
    const resolver = jest.fn(async () => tree);
    await setBrowseTree('root', resolver);
    fireBrowseRequest('root', 99);
    await new Promise((r) => setImmediate(r));
    const wire = findCall('provideBrowseChildren')[0]!.args[1];
    expect(wire).toMatchSnapshot();
  });
});

describe('children style', () => {
  it('sends the root style before the root id', async () => {
    await setBrowseTree('root', async () => [], {
      childrenStyle: { browsable: 'grid', playable: 'list' },
    });
    const names = mockNativeCalls.map((c) => c.name);
    expect(findCall('setBrowseRootChildrenStyle')[0]?.args).toEqual([
      { browsable: 'grid', playable: 'list' },
    ]);
    expect(names.indexOf('setBrowseRootChildrenStyle')).toBeLessThan(
      names.indexOf('setBrowseTree')
    );
  });

  it('clears the root style when none is given', async () => {
    await setBrowseTree('root', async () => []);
    expect(findCall('setBrowseRootChildrenStyle')[0]?.args).toEqual([{}]);
  });

  it('sends a folder its style and drops it from a playable item', async () => {
    const folder: BrowseNode = {
      id: 'albums',
      title: 'Albums',
      playable: false,
      browsable: true,
      childrenStyle: { playable: 'grid' },
    };
    const track: BrowseNode = {
      id: 'track',
      title: 'Track',
      playable: true,
      browsable: false,
      childrenStyle: { playable: 'grid' },
    };
    await setBrowseTree('root', async () => [folder, track]);
    fireBrowseRequest('root', 1);
    await Promise.resolve();
    await Promise.resolve();
    const [, children] = findCall('provideBrowseChildren')[0]!.args as [
      number,
      Record<string, unknown>[],
    ];
    expect(children[0]!.childrenStyle).toEqual({ playable: 'grid' });
    expect(children[1]).not.toHaveProperty('childrenStyle');
  });
});
