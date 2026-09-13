import { scenarios } from '../index';
import { probe } from '../runner';

jest.mock(
  '@anojht/react-native-audio-player',
  () => ({ __esModule: true, default: {}, Event: {} }),
  { virtual: true }
);
jest.mock('../index', () => ({
  scenarios: { 'slow-scenario': jest.fn() },
}));

type FetchInit = { signal: AbortSignal };

function mockFetch(
  impl: (url: string, init: FetchInit) => Promise<unknown>
): void {
  globalThis.fetch = jest.fn(impl) as unknown as typeof fetch;
}

function collectorAnsweringAfter(delayMs: number) {
  return (_url: string, { signal }: FetchInit) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          resolve({
            status: 200,
            json: async () => ({ name: 'slow-scenario', params: {} }),
          }),
        delayMs
      );
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      });
    });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('runs a scenario that the collector serves after 800 ms', async () => {
  mockFetch(collectorAnsweringAfter(800));
  const launch = probe();
  await jest.advanceTimersByTimeAsync(800);
  await expect(launch).resolves.toMatchObject({
    name: 'slow-scenario',
    scenario: scenarios['slow-scenario'],
  });
});

it('falls back to App when the collector never answers', async () => {
  mockFetch(collectorAnsweringAfter(60_000));
  const launch = probe();
  await jest.advanceTimersByTimeAsync(2_000);
  await expect(launch).resolves.toBeNull();
});

it('falls back without waiting when the connection is refused', async () => {
  mockFetch(() => Promise.reject(new TypeError('Network request failed')));
  await expect(probe()).resolves.toBeNull();
  expect(console.log).toHaveBeenCalledWith('[scenario] no scenario after 0 ms');
});
