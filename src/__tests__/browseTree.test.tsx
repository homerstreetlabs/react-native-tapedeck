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

    expect(resolver).toHaveBeenCalledWith('root');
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

  it('replaces the prior listener when called again', async () => {
    const resolverA = jest.fn(async () => [] as BrowseNode[]);
    const resolverB = jest.fn(async () => [] as BrowseNode[]);
    await setBrowseTree('root', resolverA);
    await setBrowseTree('root2', resolverB);
    fireBrowseRequest('x', 1);
    await new Promise((r) => setImmediate(r));
    expect(resolverA).not.toHaveBeenCalled();
    expect(resolverB).toHaveBeenCalledWith('x');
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
