/**
 * Tests for the JS-side audio-cache layer.
 *
 * Native eviction/persistence cannot be unit tested without a device — see
 * the manual verification plan in the PR body.
 */

import type { AudioCacheConfig } from '../interfaces/AudioCache';

const mockNative = {
  configureAudioCache: jest.fn(async (_cfg: unknown) => undefined),
  prefetch: jest.fn(async (_url: string, _cacheKey: string) => undefined),
  evictFromCache: jest.fn(async (_url: string) => undefined),
  clearCache: jest.fn(async () => undefined),
  getCacheStats: jest.fn(async () => ({
    bytesUsed: 0,
    itemCount: 0,
    hits: 0,
    misses: 0,
  })),
  // Used by the playback-path cacheKey threading tests (C1 follow-up).
  add: jest.fn(async (_tracks: unknown[], _index: number) => 0),
  load: jest.fn(async (_track: unknown) => 0),
  // unused but required for module loading
  addListener: jest.fn(),
  removeListeners: jest.fn(),
  getConstants: () => ({
    CAPABILITY_PLAY: 0,
    CAPABILITY_PLAY_FROM_ID: 0,
    CAPABILITY_PLAY_FROM_SEARCH: 0,
    CAPABILITY_PAUSE: 0,
    CAPABILITY_STOP: 0,
    CAPABILITY_SEEK_TO: 0,
    CAPABILITY_SKIP: 0,
    CAPABILITY_SKIP_TO_NEXT: 0,
    CAPABILITY_SKIP_TO_PREVIOUS: 0,
    CAPABILITY_SET_RATING: 0,
    CAPABILITY_JUMP_FORWARD: 0,
    CAPABILITY_JUMP_BACKWARD: 0,
    STATE_NONE: 'none',
    STATE_READY: 'ready',
    STATE_PLAYING: 'playing',
    STATE_PAUSED: 'paused',
    STATE_STOPPED: 'stopped',
    STATE_BUFFERING: 'buffering',
    STATE_LOADING: 'loading',
    RATING_HEART: 0,
    RATING_THUMBS_UP_DOWN: 0,
    RATING_3_STARS: 0,
    RATING_4_STARS: 0,
    RATING_5_STARS: 0,
    RATING_PERCENTAGE: 0,
    REPEAT_OFF: 0,
    REPEAT_TRACK: 1,
    REPEAT_QUEUE: 2,
    PITCH_ALGORITHM_LINEAR: -1,
    PITCH_ALGORITHM_MUSIC: -2,
    PITCH_ALGORITHM_VOICE: -3,
  }),
};

jest.mock('../NativeTrackPlayer', () => ({
  __esModule: true,
  default: mockNative,
  Constants: mockNative.getConstants(),
}));

// Lazy-import after the mock is in place.

const trackPlayer =
  require('../trackPlayer') as typeof import('../trackPlayer');

describe('Audio cache JS layer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('cacheKeyTransform', () => {
    it('passes the raw URL when no transform is configured', async () => {
      await trackPlayer.configureAudioCache({ maxBytes: 1024 });
      await trackPlayer.prefetch('https://cdn.example.com/a.mp3?sig=xyz');
      expect(mockNative.prefetch).toHaveBeenCalledWith(
        'https://cdn.example.com/a.mp3?sig=xyz',
        'https://cdn.example.com/a.mp3?sig=xyz'
      );
    });

    it('applies the transform to prefetch and evictFromCache', async () => {
      const transform = jest.fn(
        (url: string) => new URL(url).pathname // strip query string
      );
      const config: AudioCacheConfig = {
        maxBytes: 1024,
        cacheKeyTransform: transform,
      };
      await trackPlayer.configureAudioCache(config);

      await trackPlayer.prefetch(
        'https://cdn.example.com/track-1.mp3?Expires=12345&Sig=abc'
      );
      await trackPlayer.prefetch(
        'https://cdn.example.com/track-1.mp3?Expires=99999&Sig=def'
      );

      // Two distinct URLs, but the transform reduces them to the same key.
      // The download itself must use the real (signed) URL: the key has
      // the auth stripped and would not be authorized.
      expect(transform).toHaveBeenCalledTimes(2);
      expect(mockNative.prefetch).toHaveBeenNthCalledWith(
        1,
        'https://cdn.example.com/track-1.mp3?Expires=12345&Sig=abc',
        '/track-1.mp3'
      );
      expect(mockNative.prefetch).toHaveBeenNthCalledWith(
        2,
        'https://cdn.example.com/track-1.mp3?Expires=99999&Sig=def',
        '/track-1.mp3'
      );

      await trackPlayer.evictFromCache(
        'https://cdn.example.com/track-1.mp3?Expires=11111&Sig=ghi'
      );
      expect(mockNative.evictFromCache).toHaveBeenCalledWith('/track-1.mp3');
    });

    it('does not serialize the transform across the bridge', async () => {
      const transform = (u: string) => u;
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      const cfgArg = mockNative.configureAudioCache.mock.calls[0]![0] as Record<
        string,
        unknown
      >;
      expect(cfgArg).not.toHaveProperty('cacheKeyTransform');
      expect(cfgArg).toEqual({ maxBytes: 1024 });
    });

    it('rejects a transform that returns an empty / non-string value', async () => {
      const bad: AudioCacheConfig = {
        maxBytes: 1024,
        // intentionally bad: returns empty string
        cacheKeyTransform: () => '',
      };
      await trackPlayer.configureAudioCache(bad);
      await expect(trackPlayer.prefetch('https://x/a.mp3')).rejects.toThrow(
        /cacheKeyTransform/
      );
    });
  });

  describe('configureAudioCache(null)', () => {
    it('clears the active transform and forwards null to native', async () => {
      const transform = jest.fn((u: string) => `key:${u}`);
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      await trackPlayer.prefetch('https://x/a.mp3');
      expect(transform).toHaveBeenCalledTimes(1);

      await trackPlayer.configureAudioCache(null);
      expect(mockNative.configureAudioCache).toHaveBeenLastCalledWith(null);

      // After clearing, the transform must NOT be applied any more.
      await trackPlayer.prefetch('https://x/b.mp3');
      expect(transform).toHaveBeenCalledTimes(1);
      expect(mockNative.prefetch).toHaveBeenLastCalledWith(
        'https://x/b.mp3',
        'https://x/b.mp3'
      );
    });
  });

  describe('getCacheStats', () => {
    it('returns the shape promised by CacheStats', async () => {
      mockNative.getCacheStats.mockResolvedValueOnce({
        bytesUsed: 12345,
        itemCount: 3,
        hits: 7,
        misses: 2,
      });
      const stats = await trackPlayer.getCacheStats();
      expect(stats).toEqual({
        bytesUsed: 12345,
        itemCount: 3,
        hits: 7,
        misses: 2,
      });
    });
  });

  describe('clearCache', () => {
    it('forwards to native', async () => {
      await trackPlayer.clearCache();
      expect(mockNative.clearCache).toHaveBeenCalledTimes(1);
    });
  });

  describe('resolveCacheKey', () => {
    it('is a noop when no transform is configured', async () => {
      await trackPlayer.configureAudioCache(null);
      expect(trackPlayer.resolveCacheKey('https://x/y')).toBe('https://x/y');
    });
  });

  // C1 follow-up: playback-path cache-key threading. When a transform
  // is configured, `add()` / `load()` ship the resolved key on each
  // track so the native cache uses the same key as `prefetch()`.
  describe('playback-path cacheKey threading', () => {
    it('does not attach cacheKey when no transform is configured', async () => {
      await trackPlayer.configureAudioCache({ maxBytes: 1024 });
      await trackPlayer.add({ url: 'https://cdn.example.com/track-1.mp3' });
      const sentTracks = mockNative.add.mock.calls[0]![0] as Array<
        Record<string, unknown>
      >;
      expect(sentTracks[0]).not.toHaveProperty('cacheKey');
      // URL is preserved.
      expect(sentTracks[0]!.url).toBe('https://cdn.example.com/track-1.mp3');
    });

    it('attaches the transform output as cacheKey on add()', async () => {
      const transform = jest.fn((url: string) => new URL(url).pathname);
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      await trackPlayer.add([
        { url: 'https://cdn.example.com/track-1.mp3?Sig=abc' },
        { url: 'https://cdn.example.com/track-2.mp3?Sig=def' },
      ]);
      const sentTracks = mockNative.add.mock.calls[0]![0] as Array<
        Record<string, unknown>
      >;
      expect(sentTracks[0]!.cacheKey).toBe('/track-1.mp3');
      expect(sentTracks[1]!.cacheKey).toBe('/track-2.mp3');
      // URLs are preserved so native can still issue the network fetch.
      expect(sentTracks[0]!.url).toBe(
        'https://cdn.example.com/track-1.mp3?Sig=abc'
      );
    });

    it('attaches the transform output as cacheKey on load()', async () => {
      const transform = (url: string) => new URL(url).pathname;
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      await trackPlayer.load({
        url: 'https://cdn.example.com/track-9.mp3?Sig=xyz',
      });
      const sentTrack = mockNative.load.mock.calls[0]![0] as Record<
        string,
        unknown
      >;
      expect(sentTrack.cacheKey).toBe('/track-9.mp3');
      expect(sentTrack.url).toBe('https://cdn.example.com/track-9.mp3?Sig=xyz');
    });

    it('does not attach cacheKey for local (non-http) URLs', async () => {
      const transform = jest.fn((u: string) => `key:${u}`);
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      await trackPlayer.add({ url: 'file:///tmp/local.mp3' });
      const sentTracks = mockNative.add.mock.calls[0]![0] as Array<
        Record<string, unknown>
      >;
      expect(sentTracks[0]).not.toHaveProperty('cacheKey');
      expect(transform).not.toHaveBeenCalled();
    });

    it('drops cacheKey silently when the transform throws', async () => {
      const transform = () => ''; // empty string -> throws inside resolveCacheKey
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      await trackPlayer.add({ url: 'https://cdn.example.com/track.mp3' });
      const sentTracks = mockNative.add.mock.calls[0]![0] as Array<
        Record<string, unknown>
      >;
      // The playback path degrades gracefully — no cacheKey shipped,
      // but the track still makes it to native so playback proceeds.
      expect(sentTracks[0]).not.toHaveProperty('cacheKey');
      expect(sentTracks[0]!.url).toBe('https://cdn.example.com/track.mp3');
    });

    it('stops attaching cacheKey after configureAudioCache(null)', async () => {
      const transform = (u: string) => `key:${u}`;
      await trackPlayer.configureAudioCache({
        maxBytes: 1024,
        cacheKeyTransform: transform,
      });
      await trackPlayer.add({ url: 'https://x/a.mp3' });
      let sent = mockNative.add.mock.calls[0]![0] as Array<
        Record<string, unknown>
      >;
      expect(sent[0]!.cacheKey).toBe('key:https://x/a.mp3');

      await trackPlayer.configureAudioCache(null);
      await trackPlayer.add({ url: 'https://x/b.mp3' });
      sent = mockNative.add.mock.calls[1]![0] as Array<Record<string, unknown>>;
      expect(sent[0]).not.toHaveProperty('cacheKey');
    });
  });
});
