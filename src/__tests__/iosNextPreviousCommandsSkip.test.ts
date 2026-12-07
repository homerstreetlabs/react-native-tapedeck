/* eslint-disable @typescript-eslint/no-explicit-any */
// Pin the JS surface for the AirPods next/previous → skip remap.
//
// The behaviour itself lives in iOS native (see
// `ios/TrackPlayer.swift` — `handleNextTrackCommand` /
// `handlePreviousTrackCommand` branch on the flag and become a jump by
// the configured interval). These tests guard against silent regressions on the JS
// surface: the type definition exists, the option threads through
// `updateOptions` to the native module, and the default stays `false`
// so existing music-app integrations are unaffected.

jest.mock('react-native', () => {
  const native = {
    setupPlayer: jest.fn(async () => undefined),
    updateOptions: jest.fn(async () => undefined),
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
    AppRegistry: { registerHeadlessTask: jest.fn() },
    Image: { resolveAssetSource: jest.fn(() => null) },
  };
});

import * as fs from 'fs';
import * as path from 'path';

import type { UpdateOptions } from '../interfaces';
import { updateOptions } from '../trackPlayer';

const RN = jest.requireMock('react-native') as {
  __mockNative: { updateOptions: jest.Mock };
};

describe('UpdateOptions.iosNextPreviousCommandsSkip', () => {
  beforeEach(() => {
    RN.__mockNative.updateOptions.mockClear();
  });

  it('typechecks as an optional boolean', () => {
    const a: UpdateOptions = { iosNextPreviousCommandsSkip: true };
    const b: UpdateOptions = { iosNextPreviousCommandsSkip: false };
    const c: UpdateOptions = {}; // omitted is fine
    expect(a.iosNextPreviousCommandsSkip).toBe(true);
    expect(b.iosNextPreviousCommandsSkip).toBe(false);
    expect(c.iosNextPreviousCommandsSkip).toBeUndefined();
  });

  it('threads through updateOptions to the native module', async () => {
    await updateOptions({ iosNextPreviousCommandsSkip: true });
    expect(RN.__mockNative.updateOptions).toHaveBeenCalledTimes(1);
    const arg = RN.__mockNative.updateOptions.mock.calls[0][0];
    expect(arg.iosNextPreviousCommandsSkip).toBe(true);
  });

  it('does not invent the option when caller omits it', async () => {
    await updateOptions({ progressUpdateEventInterval: 5 });
    const arg = RN.__mockNative.updateOptions.mock.calls[0][0];
    // The wrapper must NOT default the flag to `true` — that would
    // silently change behaviour for every existing app.
    expect(arg.iosNextPreviousCommandsSkip).toBeUndefined();
  });
});

describe('iOS handler branches on the flag (source-level pin)', () => {
  // Reading the Swift source to assert on the branch is more
  // maintainable than wiring up an iOS unit-test harness for one
  // line of behaviour. If a future refactor drops the branch, this
  // test catches it.
  const swiftSource = fs.readFileSync(
    path.join(__dirname, '..', '..', 'ios', 'TrackPlayer.swift'),
    'utf8'
  );

  const handler = (name: string) => {
    const match = swiftSource.match(
      new RegExp(`${name}\\s*=\\s*\\{[\\s\\S]*?\\n {8}\\}`)
    );
    expect(match).not.toBeNull();
    return match![0];
  };

  // The jump goes through the same path as the jump buttons: the event
  // when JS listens for it, the seek otherwise, never both.
  it('handleNextTrackCommand reads iosNextPreviousCommandsSkip', () => {
    const next = handler('handleNextTrackCommand');
    expect(next).toMatch(
      /if \(self\.iosNextPreviousCommandsSkip\) \{\s*return self\.handleRemote\(\.jumpForward\(\(self\.forwardJumpInterval \?\? 30\)\.doubleValue\)\)/
    );
    expect(next).toMatch(/return self\.handleRemote\(\.next\)/);
    expect(next).not.toMatch(/seek\(by:/);
    expect(next).not.toMatch(/emit\(/);
  });

  it('handlePreviousTrackCommand reads iosNextPreviousCommandsSkip', () => {
    const prev = handler('handlePreviousTrackCommand');
    expect(prev).toMatch(
      /if \(self\.iosNextPreviousCommandsSkip\) \{\s*return self\.handleRemote\(\.jumpBackward\(\(self\.backwardJumpInterval \?\? 15\)\.doubleValue\)\)/
    );
    expect(prev).toMatch(/return self\.handleRemote\(\.previous\)/);
    expect(prev).not.toMatch(/seek\(by:/);
    expect(prev).not.toMatch(/emit\(/);
  });

  it('a jump either emits or seeks', () => {
    const fn = swiftSource.match(
      /private func handleRemote\(_ command: RemoteCommand\)[\s\S]*?\n {4}\}/
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(
      /if jsHandles \{\s*emit\(event: command\.event, body: command\.body\)\s*return MPRemoteCommandHandlerStatus\.success\s*\}/
    );
    expect(fn![0]).toMatch(
      /case \.jumpForward\(let interval\): player\.seek\(by: interval\)/
    );
    expect(fn![0]).toMatch(
      /case \.jumpBackward\(let interval\): player\.seek\(by: -interval\)/
    );
  });
});
