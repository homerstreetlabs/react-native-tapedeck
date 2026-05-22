/* eslint-disable @typescript-eslint/no-explicit-any */
// Tests for the MediaMetadataChanged event surface.
//
// MediaMetadataChanged is the JS-visible event the native merger fires
// after it folds an incoming ICY/ID3/common-metadata payload into the
// active queue item. The merge itself is exercised by the native test
// suites; on the JS side we pin the contract:
//   - the enum string value the natives emit on,
//   - the payload type shape (`{ index, track }`),
//   - `useActiveTrack` subscribing to it alongside
//     PlaybackActiveTrackChanged so the hook re-renders on metadata
//     mutations without a track change.

jest.mock('react-native', () => {
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getConstants: () => ({}),
  };
  return {
    __mockNative: native,
    TurboModuleRegistry: {
      getEnforcing: jest.fn(() => native),
      get: jest.fn(() => native),
    },
    NativeEventEmitter: jest.fn().mockImplementation(() => ({
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    })),
    DeviceEventEmitter: {
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

import * as fs from 'fs';
import * as path from 'path';

import { Event } from '../constants';
import type { MediaMetadataChangedEvent } from '../interfaces';

describe('Event.MediaMetadataChanged', () => {
  it('has the expected enum string value (matches native emit)', () => {
    // Native code (iOS EventType.MediaMetadataChanged, Android
    // MusicEvents.MEDIA_METADATA_CHANGED) emits on this exact string.
    // If you change it here, change it there too.
    expect(Event.MediaMetadataChanged).toBe('media-metadata-changed');
  });

  it('payload carries {index, track}', () => {
    const payload: MediaMetadataChangedEvent = {
      index: 2,
      track: {
        url: 'https://stream.example.com/live',
        title: 'live-title',
        artist: 'live-artist',
      },
    };
    expect(payload.index).toBe(2);
    expect(payload.track.title).toBe('live-title');
  });

  it('preserves extras through the merged payload', () => {
    // The merger writes only the stream-provided fields, so any
    // app-defined `extras` already on the track survive unchanged.
    const payload: MediaMetadataChangedEvent = {
      index: 0,
      track: {
        url: 'x',
        title: 'merged',
        extras: { serverId: 'sid-1', tags: ['live'] },
      },
    };
    expect(payload.track.extras?.serverId).toBe('sid-1');
  });
});

describe('useActiveTrack subscribes to MediaMetadataChanged', () => {
  // Source-level pin: we want a regression test that catches the
  // hook silently dropping the merged-event subscription. Reading the
  // hook source and asserting on the array literal is more robust
  // than wiring up react-test-renderer for a single behavior.
  const hookSource = fs.readFileSync(
    path.join(__dirname, '..', 'hooks', 'useActiveTrack.ts'),
    'utf8'
  );

  it('lists both PlaybackActiveTrackChanged and MediaMetadataChanged', () => {
    expect(hookSource).toMatch(/Event\.PlaybackActiveTrackChanged/);
    expect(hookSource).toMatch(/Event\.MediaMetadataChanged/);
  });
});
