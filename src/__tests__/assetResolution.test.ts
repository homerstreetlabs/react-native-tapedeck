/* eslint-disable @typescript-eslint/no-explicit-any */
// Imported assets (`require('./file.m4a')`) are numbers and must reach
// native code as resolved sources.

jest.mock('react-native', () => {
  const native = {
    setQueue: jest.fn(async () => undefined),
    load: jest.fn(async () => undefined),
    updateMetadataForTrack: jest.fn(async () => undefined),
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
    DeviceEventEmitter: {
      addListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    Platform: { OS: 'android', select: (o: any) => o.android ?? o.default },
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: {
      resolveAssetSource: jest.fn((id: number) => ({ uri: `asset:/${id}` })),
    },
  };
});

import { load, setQueue, updateMetadataForTrack } from '../trackPlayer';

const native = (jest.requireMock('react-native') as any).__mockNative as {
  setQueue: jest.Mock;
  load: jest.Mock;
  updateMetadataForTrack: jest.Mock;
};

const asset = (id: number) => id as any;

describe('imported asset resolution', () => {
  it('setQueue resolves asset url and artwork', async () => {
    await setQueue([{ url: asset(2), artwork: asset(3), title: 'Local' }]);
    expect(native.setQueue).toHaveBeenCalledWith([
      expect.objectContaining({
        url: { uri: 'asset:/2' },
        artwork: { uri: 'asset:/3' },
      }),
    ]);
  });

  it('load resolves asset url and artwork', async () => {
    await load({ url: asset(4), artwork: asset(5) });
    expect(native.load).toHaveBeenCalledWith(
      expect.objectContaining({
        url: { uri: 'asset:/4' },
        artwork: { uri: 'asset:/5' },
      })
    );
  });

  it('updateMetadataForTrack resolves asset artwork', async () => {
    await updateMetadataForTrack(0, { artwork: asset(6) });
    expect(native.updateMetadataForTrack).toHaveBeenCalledWith(
      0,
      expect.objectContaining({ artwork: { uri: 'asset:/6' } })
    );
  });
});
