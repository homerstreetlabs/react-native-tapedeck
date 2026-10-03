// The slice of `react-native` the library and the scenario runner use on
// web, for the browser scenario harness.
type Listener = (...args: unknown[]) => unknown;

const listeners = new Map<string, Set<Listener>>();

export const DeviceEventEmitter = {
  addListener(event: string, listener: Listener) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(listener);
    return { remove: () => listeners.get(event)?.delete(listener) };
  },
  emit(event: string, ...args: unknown[]) {
    listeners.get(event)?.forEach((listener) => listener(...args));
  },
};

export const Platform = {
  OS: 'web',
  select: <T>(options: { web?: T; default?: T }) =>
    options.web ?? options.default,
};

export const AppRegistry = {
  registerHeadlessTask() {},
};

export type EmitterSubscription = { remove(): void };
