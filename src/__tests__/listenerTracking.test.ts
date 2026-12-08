type Listener = (...args: unknown[]) => unknown;
const mockListeners = new Map<string, Set<Listener>>();
const mockNativeCalls: { name: string; args: unknown[] }[] = [];

jest.mock('react-native', () => {
  const addListener = (event: string, listener: Listener) => {
    if (!mockListeners.has(event)) mockListeners.set(event, new Set());
    mockListeners.get(event)!.add(listener);
    return { remove: () => mockListeners.get(event)?.delete(listener) };
  };
  return {
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Platform: { OS: 'android' },
    DeviceEventEmitter: { addListener },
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
import { addEventListener } from '../trackPlayer';

function calls(name: string) {
  return mockNativeCalls.filter((c) => c.name === name).map((c) => c.args[0]);
}

function emit(event: string) {
  for (const listener of mockListeners.get(event) ?? []) listener({});
}

beforeEach(() => {
  mockListeners.clear();
  mockNativeCalls.length = 0;
});

describe('remote events handled in JS', () => {
  it('reports a remote event while it has a listener', () => {
    const next = addEventListener(Event.RemoteNext, () => {});
    expect(calls('setHandledRemoteEvents')).toEqual([['remote-next']]);
    next.remove();
    expect(calls('setHandledRemoteEvents')).toEqual([['remote-next'], []]);
  });

  it('reports once however many listeners an event has', () => {
    const first = addEventListener(Event.RemotePlay, () => {});
    const second = addEventListener(Event.RemotePlay, () => {});
    first.remove();
    expect(calls('setHandledRemoteEvents')).toEqual([['remote-play']]);
    second.remove();
    second.remove();
    expect(calls('setHandledRemoteEvents')).toEqual([['remote-play'], []]);
  });

  it('ignores events that are not remote commands', () => {
    addEventListener(Event.PlaybackState, () => {}).remove();
    expect(calls('setHandledRemoteEvents')).toEqual([]);
  });
});

describe('pending async listeners', () => {
  it('tells native while a listener promise is pending', async () => {
    let settle!: () => void;
    const sub = addEventListener(
      Event.RemoteNext,
      () => new Promise<void>((resolve) => (settle = resolve))
    );
    emit(Event.RemoteNext);
    expect(calls('setListenerPending')).toEqual([true]);
    settle();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls('setListenerPending')).toEqual([true, false]);
    sub.remove();
  });

  it('releases after a listener rejects', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const sub = addEventListener(Event.RemotePause, async () => {
      throw new Error('boom');
    });
    emit(Event.RemotePause);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls('setListenerPending')).toEqual([true, false]);
    sub.remove();
    warn.mockRestore();
  });

  it('asks again for each new pending promise', async () => {
    const settle: (() => void)[] = [];
    const sub = addEventListener(
      Event.RemoteNext,
      () => new Promise<void>((resolve) => settle.push(resolve))
    );
    emit(Event.RemoteNext);
    emit(Event.RemoteNext);
    expect(calls('setListenerPending')).toEqual([true, true]);
    settle[0]!();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls('setListenerPending')).toEqual([true, true]);
    settle[1]!();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls('setListenerPending')).toEqual([true, true, false]);
    sub.remove();
  });

  it('says nothing for a listener that returns no promise', () => {
    const sub = addEventListener(Event.RemoteStop, () => {});
    emit(Event.RemoteStop);
    expect(calls('setListenerPending')).toEqual([]);
    sub.remove();
  });
});
