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

const mockNativeResults = new Map<string, () => unknown>();

jest.mock('../NativeTrackPlayer', () => ({
  __esModule: true,
  default: new Proxy(
    {},
    {
      get(_target, prop: string) {
        return (...args: unknown[]) => {
          mockNativeCalls.push({ name: prop, args });
          if (prop === 'provideBrowseChildren') return undefined;
          const result = mockNativeResults.get(prop);
          return result ? Promise.resolve().then(result) : Promise.resolve();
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
import {
  addEventListener,
  getBrowseTreeInfo,
  setBrowseTree,
} from '../trackPlayer';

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
  mockNativeResults.clear();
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

describe('Android Auto persistence and timeouts', () => {
  const service = () => ktPath('auto', 'RNAudioPlayerBrowserService.kt');
  const store = () => ktPath('auto', 'BrowseStore.kt');

  it('persists the root id in SharedPreferences and the snapshot in the cache dir', () => {
    const src = store();
    expect(src).toContain(
      'getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)'
    );
    expect(src).toContain(
      'File(context.applicationContext.cacheDir, SNAPSHOT_FILE)'
    );
    expect(src).toMatch(/MAX_SNAPSHOT_PARENTS = \d+/);
    expect(src).toMatch(/MAX_SNAPSHOT_ITEMS_PER_PARENT = \d+/);
    expect(src).toMatch(/MAX_SNAPSHOT_CHARS = /);
    // Search results are never persisted.
    expect(src).toContain(
      'if (parentId.startsWith(RNAudioPlayerBrowserService.SEARCH_PARENT_ID_PREFIX)) return'
    );
    // A new root id invalidates the snapshot; clearing deletes it.
    expect(src).toContain('if (rootId == null || rootId != previous)');
  });

  it('routes setBrowseTree / clearBrowseTree through the persisting entry point', () => {
    const module = ktPath('module', 'MusicModule.kt');
    expect(module).toContain(
      'RNAudioPlayerBrowserService.setBrowseRoot(context, rootId)'
    );
    expect(module).toContain(
      'RNAudioPlayerBrowserService.setBrowseRoot(context, null)'
    );
  });

  it('falls back to the persisted root id in onGetRoot and onLoadChildren', () => {
    const src = service();
    expect(src).toContain(
      'currentRootId ?: BrowseStore.persistedRootId(context)'
    );
    const onGetRoot = src.slice(
      src.indexOf('override fun onGetRoot('),
      src.indexOf('override fun onLoadChildren(')
    );
    expect(onGetRoot).toContain('val rootId = effectiveRootId(this)');
  });

  it('times out static browse requests and answers with the snapshot', () => {
    const src = service();
    expect(src).not.toContain('No timeout for static browse');
    expect(src).toContain('BROWSE_TIMEOUT_MS = SEARCH_TIMEOUT_MS');
    const onLoadChildren = src.slice(
      src.indexOf('override fun onLoadChildren('),
      src.indexOf('private fun askJs(')
    );
    expect(onLoadChildren).toContain(
      'askJs(parentId, query = null, result = result)'
    );
    expect(src).toContain(
      'BrowseStore.snapshotFor(this, timedOut.parentId) ?: emptyList()'
    );
    expect(src).toContain(
      'timeoutHandler.postDelayed(timeoutRunnable, BROWSE_TIMEOUT_MS)'
    );
  });

  it('ignores unknown request ids and keeps late answers for the next request', () => {
    const src = service();
    const provide = src.slice(
      src.indexOf('fun provideChildren('),
      src.indexOf('private fun onBrowseRootRegistered(')
    );
    expect(provide).toContain(
      'val lateParentId = timedOutRequests.remove(requestId) ?: return'
    );
    expect(provide).toContain(
      'BrowseStore.storeSnapshot(this, lateParentId, items)'
    );
    expect(provide).toContain(
      'BrowseStore.storeSnapshot(this, pending.parentId, items)'
    );
  });

  it('re-emits waiting requests and notifies Auto when JS registers its tree', () => {
    const src = service();
    const registered = src.slice(
      src.indexOf('private fun onBrowseRootRegistered(')
    );
    expect(registered).toContain(
      'emitBrowseChildrenRequested(pending.parentId, requestId, query)'
    );
    expect(registered).toContain('notifyChildrenChangedSafely(it)');
  });

  it('keeps MusicService session-token re-attachment from draining requests', () => {
    const src = service();
    const setRootId = src.slice(src.indexOf('fun setRootId(rootId: String?)'));
    expect(setRootId).toMatch(
      /if \(rootId == currentRootId\) \{\s+instance\?\.attachSessionTokenIfReady\(\)\s+return/
    );
  });
});

describe('CarPlay persistence and timeouts', () => {
  const bridge = () => carPlayPath('RNAudioPlayerCarPlayBridge.m');
  const header = () => carPlayPath('RNAudioPlayerCarPlayBridge.h');

  it('persists rootId and tabs under namespaced NSUserDefaults keys', () => {
    const src = bridge();
    expect(src).toContain('@"com.anojht.audioplayer.carplay.rootId"');
    expect(src).toContain('@"com.anojht.audioplayer.carplay.tabs"');
    // Restored when the singleton is created (first access).
    const init = src.slice(
      src.indexOf('- (instancetype)init {'),
      src.indexOf('#pragma mark - Persistence (root id / tabs)')
    );
    expect(init).toContain('[self restorePersistedConfiguration]');
    // Tabs are sanitized to JSON-safe values before they are stored.
    expect(src).toContain(
      '_tabs = [RNAudioPlayerCarPlayBridge sanitizedTabs:tabs ?: @[]];'
    );
    expect(src).toContain('[NSJSONSerialization isValidJSONObject:tabs]');
  });

  it('keeps a bounded JSON snapshot in the Caches directory', () => {
    const src = bridge();
    expect(src).toContain('URLsForDirectory:NSCachesDirectory');
    expect(src).toMatch(/kRNAPCarPlaySnapshotMaxParents = \d+/);
    expect(src).toMatch(/kRNAPCarPlaySnapshotMaxItemsPerParent = \d+/);
    expect(src).toMatch(/kRNAPCarPlaySnapshotMaxBytes = /);
    expect(src).toContain(
      'if ([parentId hasPrefix:kRNAPCarPlaySearchPrefix]) return;'
    );
    expect(src).toContain('[NSJSONSerialization isValidJSONObject:bounded]');
    expect(src).toContain('writeToURL:url atomically:YES');
  });

  it('clears persisted state on clearBrowseTree', () => {
    const src = bridge();
    const clear = src.slice(
      src.indexOf('- (void)clearBrowseState {'),
      src.indexOf('- (NSDictionary<NSString *, id> *)browseTreeInfo {')
    );
    expect(clear).toContain('[self persistRootId:nil]');
    expect(clear).toContain('[self persistTabs:@[]]');
    expect(clear).toContain('[self clearSnapshot]');
  });

  it('times out children requests and answers with the snapshot', () => {
    const src = bridge();
    expect(header()).toContain(
      'FOUNDATION_EXPORT NSTimeInterval const RNAudioPlayerCarPlayBrowseTimeout;'
    );
    expect(src).toContain(
      'NSTimeInterval const RNAudioPlayerCarPlayBrowseTimeout = 10.0;'
    );
    expect(src).toContain('[weakSelf timeOutRequestId:key];');
    const timeout = src.slice(src.indexOf('- (void)timeOutRequestId:'));
    expect(timeout).toContain('completion(snapshot ?: @[]);');
    // No emitter, or JS not registered yet: snapshot right away.
    expect(src).toContain(
      'if (emitter == nil || (!strongSelf.rootRegisteredThisLaunch && snapshot != nil))'
    );
  });

  it('ignores replies for unknown request ids', () => {
    const src = bridge();
    const provide = src.slice(src.indexOf('- (void)provideChildren:'));
    expect(provide).toContain('if (completion == nil) {');
    expect(provide).toContain('if (lateParentId == nil) return;');
  });

  it('re-emits waiting requests when JS registers its root', () => {
    const src = bridge();
    const setRoot = src.slice(
      src.indexOf('- (void)setRootId:(nullable NSString *)rootId {'),
      src.indexOf('- (void)setTabs:')
    );
    expect(setRoot).toContain('[strongSelf reemitPendingRequests];');
    expect(setRoot).toContain('[self persistRootId:rootId];');
  });
});

describe('CarPlay in-place updates', () => {
  const scene = () => carPlayPath('RNAudioPlayerCarPlaySceneDelegate.m');
  const method = (src: string, signature: string) => {
    const start = src.indexOf(signature);
    expect(start).toBeGreaterThan(-1);
    const next = src.indexOf('\n- (', start + signature.length);
    return src.slice(start, next === -1 ? undefined : next);
  };

  it('rebuilds the root only when the root id or root kind changes', () => {
    const refresh = method(scene(), '- (void)refreshRootTemplate {');
    expect(refresh).toContain(
      'if (!self.hasInstalledRoot || !sameRoot || wantsTabs != hasTabs) {'
    );
    expect(refresh).toContain('[self installRootTemplate];');
    expect(refresh).toContain('[self refreshVisibleTemplatesInPlace];');
    expect(refresh).not.toContain('setRootTemplate:');
  });

  it('updates the tab bar with updateTemplates only when the tab set changed', () => {
    const src = scene();
    const refresh = method(src, '- (void)refreshRootTemplate {');
    expect(refresh).toContain(
      'if (wantsTabs && ![tabs isEqualToArray:self.installedTabs]) {'
    );
    const update = method(src, '- (void)updateTabBarWithTabs:');
    expect(update).toContain('[tabBar updateTemplates:templates];');
    // Existing tab templates are reused by id.
    expect(update).toContain('[self.tabTemplatesById objectForKey:tabId]');
  });

  it('refreshes visible lists with updateSections instead of replacing them', () => {
    const src = scene();
    const reload = method(src, '- (void)reloadTemplate:');
    expect(reload).toContain('[strongTemplate updateSections:');
    // A timed-out refresh answers empty; it must not blank the list.
    expect(reload.indexOf('if (children.count == 0) return;')).toBeGreaterThan(
      -1
    );
    expect(reload.indexOf('if (children.count == 0) return;')).toBeLessThan(
      reload.indexOf('[strongTemplate updateSections:')
    );
    const listRoot = method(src, '- (void)installListRootTemplate {');
    // The root list is installed once and populated in place.
    expect(listRoot.match(/setRootTemplate:/g)).toHaveLength(1);
    const inPlace = method(src, '- (void)refreshVisibleTemplatesInPlace {');
    expect(inPlace).toContain('self.rootListTemplate');
    expect(inPlace).toContain('self.tabTemplatesById');
    expect(inPlace).toContain('self.pushedNodes');
  });

  it('tracks pushed lists weakly and pops only when their node vanished', () => {
    const src = scene();
    expect(src).toContain(
      '@property (nonatomic, weak, nullable) CPListTemplate *listTemplate;'
    );
    expect(src).toContain('[NSMapTable strongToWeakObjectsMapTable]');
    const pop = method(src, '- (void)popPushedNodesMissingFromChildren:');
    expect(pop).toContain('[childId isEqualToString:node.nodeId]');
    expect(pop).toContain('[childTitle isEqualToString:node.title]');
    expect(pop).toContain('[self popToContainerOfPushedNode:node];');
    const popTo = method(src, '- (void)popToContainerOfPushedNode:');
    expect(popTo).toContain('[controller.templates containsObject:container]');
  });

  it('documents the limitations of in-place updates', () => {
    expect(scene()).toContain('// In-place updates (`refreshRootTemplate`)');
    expect(scene()).toContain('//   - Limitations:');
  });
});

describe('Android Auto cold-start JS (opt-in)', () => {
  const service = () => ktPath('auto', 'RNAudioPlayerBrowserService.kt');

  it('is gated by an application meta-data flag that defaults to off', () => {
    const src = service();
    expect(src).toContain(
      'const val AUTO_START_JS_META_DATA = "com.anojht.audioplayer.AUTO_START_JS"'
    );
    expect(src).toContain(
      'info.metaData?.getBoolean(AUTO_START_JS_META_DATA, false) ?: false'
    );
    // The library manifest must not turn it on for every app.
    expect(read('android', 'src', 'main', 'AndroidManifest.xml')).not.toContain(
      'AUTO_START_JS'
    );
  });

  it('binds the playback service instead of starting a foreground service', () => {
    const src = service();
    const start = src.slice(
      src.indexOf('private fun maybeStartJs()'),
      src.indexOf('private fun isAutoStartJsEnabled()')
    );
    expect(start).toContain(
      'if (currentRootId != null || jsStartConnection != null) return'
    );
    expect(start).toContain('Context.BIND_AUTO_CREATE');
    expect(start).toContain('musicBinder.service.startPlaybackServiceTask()');
    expect(start).not.toMatch(/startForegroundService|startService\(/);
    // The binding is released with the browser service.
    const onDestroy = src.slice(
      src.indexOf('override fun onDestroy()'),
      src.indexOf('override fun onGetRoot(')
    );
    expect(onDestroy).toContain('unbindService(connection)');
  });

  it('is exposed through the Expo config plugin', () => {
    const plugin = read('plugin', 'src', 'withAndroidAuto.ts');
    expect(plugin).toContain('autoStartJs?: boolean;');
    expect(plugin).toContain(
      "const AUTO_START_JS_META = 'com.anojht.audioplayer.AUTO_START_JS';"
    );
    expect(plugin).toContain('removeMetaDataItemFromMainApplication');
  });
});

describe('getBrowseTreeInfo', () => {
  it('returns the persisted root id reported by native', async () => {
    mockNativeResults.set('getBrowseTreeInfo', () => ({
      hasPersistedTree: true,
      rootId: 'root',
    }));
    await expect(getBrowseTreeInfo()).resolves.toEqual({
      hasPersistedTree: true,
      rootId: 'root',
    });
  });

  it('reports no tree when native has none', async () => {
    mockNativeResults.set('getBrowseTreeInfo', () => ({
      hasPersistedTree: false,
    }));
    await expect(getBrowseTreeInfo()).resolves.toEqual({
      hasPersistedTree: false,
    });
  });

  it('normalises malformed native results and errors', async () => {
    mockNativeResults.set('getBrowseTreeInfo', () => ({
      hasPersistedTree: true,
      rootId: 42,
    }));
    await expect(getBrowseTreeInfo()).resolves.toEqual({
      hasPersistedTree: false,
    });
    mockNativeResults.set('getBrowseTreeInfo', () => {
      throw new Error('boom');
    });
    await expect(getBrowseTreeInfo()).resolves.toEqual({
      hasPersistedTree: false,
    });
  });

  it('is implemented on Android, iOS and web', () => {
    expect(ktPath('module', 'MusicModule.kt')).toContain(
      'override fun getBrowseTreeInfo(callback: Promise)'
    );
    expect(read('ios', 'TrackPlayer.mm')).toContain(
      '[[RNAudioPlayerCarPlayBridge sharedInstance] browseTreeInfo]'
    );
    expect(carPlayPath('RNAudioPlayerCarPlayBridge.h')).toContain(
      '- (NSDictionary<NSString *, id> *)browseTreeInfo;'
    );
    expect(read('web', 'TrackPlayerModule.ts')).toContain(
      'public async getBrowseTreeInfo()'
    );
  });
});
