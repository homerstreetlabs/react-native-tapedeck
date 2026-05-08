/**
 * Tests for the cross-platform AirPlay route picker component and the
 * `presentAirPlayPicker` imperative API. The iOS-native side is not covered
 * here — its implementation lives in Swift/Objective-C and is exercised
 * manually with hardware (Apple TV / AirPlay receiver) per the PR's
 * verification plan.
 */

// The TurboModule isn't registered in the Jest environment, so stub the
// native module before `trackPlayer.ts` imports it. We only stub the methods
// that this test exercises directly. `presentAirPlayPicker` should throw
// before reaching the native bridge on Android/web — but we still need a
// callable shape so module load doesn't crash.
jest.mock('../NativeTrackPlayer', () => ({
  __esModule: true,
  Constants: {},
  default: {
    presentAirPlayPicker: jest.fn().mockResolvedValue(undefined),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  },
}));

import { Platform } from 'react-native';

import { AirPlayRoutePicker } from '../components/AirPlayRoutePicker';
import { presentAirPlayPicker } from '../trackPlayer';

function setPlatform(os: 'ios' | 'android' | 'web' | 'windows' | 'macos') {
  (Platform as { OS: string }).OS = os;
}

describe('AirPlayRoutePicker (component export)', () => {
  it('is a callable React component', () => {
    expect(typeof AirPlayRoutePicker).toBe('function');
  });

  it('renders without throwing when invoked with no props', () => {
    // Whichever platform variant Jest's `react-native` preset resolves
    // (`.ios.tsx` by default), it must construct a valid React element.
    const element = AirPlayRoutePicker({});
    expect(element).not.toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((element as any).type).toBeDefined();
  });

  it('renders without throwing when invoked with all documented props', () => {
    const element = AirPlayRoutePicker({
      tintColor: '#FF0000',
      activeTintColor: '#00FF00',
      prioritizesVideoDevices: true,
      testID: 'airplay-picker',
    });
    expect(element).not.toBeNull();
  });
});

describe('presentAirPlayPicker (imperative API)', () => {
  it('rejects on Android with a clear error', async () => {
    setPlatform('android');
    await expect(presentAirPlayPicker()).rejects.toThrow(
      /AirPlay is not supported/i
    );
  });

  it('rejects on web with a clear error', async () => {
    setPlatform('web');
    await expect(presentAirPlayPicker()).rejects.toThrow(
      /AirPlay is not supported/i
    );
  });

  it('forwards to the native module on iOS', async () => {
    setPlatform('ios');
    await expect(presentAirPlayPicker()).resolves.toBeUndefined();
  });
});
