// Source-level pins for how iOS handles lock screen, headset and car
// commands, following the convention in `iosPlaybackFixes.test.ts`. The
// behaviour is covered on a simulator by the `ios-remote-*` scenarios in
// `example/src/scenarios/iosRemoteCommands.ts`.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

const extract = (source: string, pattern: RegExp) => {
  const match = source.match(pattern);
  expect(match).not.toBeNull();
  return match![0];
};

const swift = repoFile('ios', 'TrackPlayer.swift');
const mm = repoFile('ios', 'TrackPlayer.mm');

describe('iOS remote commands without a JS listener', () => {
  const handleRemote = extract(
    swift,
    /private func handleRemote\(_ command: RemoteCommand\)[\s\S]*?\n {4}\}/
  );

  it('emits only the events JS listens for', () => {
    expect(handleRemote).toMatch(
      /let jsHandles = handledRemoteEvents\.contains\(command\.event\.rawValue\)/
    );
    expect(handleRemote).toMatch(
      /if jsHandles \{\s*emit\(event: command\.event, body: command\.body\)\s*return MPRemoteCommandHandlerStatus\.success\s*\}/
    );
  });

  it.each([
    ['play', /case \.play:\s*if !startPlayback\(\)/],
    ['pause', /case \.pause: player\.pause\(\)/],
    ['stop', /case \.stop: player\.stop\(\)/],
    ['next', /case \.next: player\.next\(\)/],
    ['previous', /case \.previous: player\.previous\(\)/],
    ['seek', /case \.seek\(let position\): player\.seek\(to: position\)/],
  ])('carries out %s otherwise', (_name, pattern) => {
    expect(handleRemote).toMatch(pattern);
  });

  it.each([
    ['handlePlayCommand', /handleRemote\(\.play\)/],
    ['handlePauseCommand', /handleRemote\(\.pause\)/],
    ['handleStopCommand', /handleRemote\(\.stop\)/],
    [
      'handleChangePlaybackPositionCommand',
      /handleRemote\(\.seek\(to: event\.positionTime\)\)/,
    ],
    ['handleSkipForwardCommand', /handleRemote\(\.jumpForward\(/],
    ['handleSkipBackwardCommand', /handleRemote\(\.jumpBackward\(/],
    [
      'handleTogglePlayPauseCommand',
      /handleRemote\(self\.toggleStartsPlayback \? \.play : \.pause\)/,
    ],
  ])('%s goes through the shared path', (name, pattern) => {
    const handler = extract(
      swift,
      new RegExp(`remoteCommandController\\.${name} = \\{[\\s\\S]*?\\n {8}\\}`)
    );
    expect(handler).toMatch(pattern);
    expect(handler).not.toMatch(/emit\(/);
  });

  it('the toggle plays unless playback is requested and active', () => {
    const toggle = extract(
      swift,
      /private var toggleStartsPlayback: Bool \{[\s\S]*?\n {4}\}/
    );
    expect(toggle).toMatch(/if !player\.playWhenReady \{ return true \}/);
    expect(toggle).toMatch(
      /case \.idle, \.stopped, \.ended, \.failed: return true/
    );
    expect(toggle).not.toMatch(/\.paused/);
  });

  it('lists remote-play-pause without ever emitting it', () => {
    expect(swift).toMatch(/events\.append\("remote-play-pause"\)/);
    expect(swift).not.toMatch(/RemotePlayPause/);
  });
});

describe('iOS handled remote events', () => {
  it('the module implements the spec methods', () => {
    expect(mm).toMatch(
      /- \(void\)setHandledRemoteEvents:\(NSArray \*\)eventNames \{[\s\S]*?\[nativeTrackPlayer setHandledRemoteEvents:names\]/
    );
    expect(mm).toMatch(
      /- \(void\)setListenerPending:\(BOOL\)pending \{\s*\[nativeTrackPlayer setListenerPending:pending\];/
    );
    expect(mm).toMatch(
      /- \(void\)setBrowseRootChildrenStyle:\(NSDictionary \*\)style \{\}/
    );
  });

  it('forgets the JS listeners when the module is torn down', () => {
    const invalidate = extract(mm, /- \(void\)invalidate \{[\s\S]*?\n\}/);
    expect(invalidate).toMatch(/\[super invalidate\];/);
    expect(invalidate).toMatch(/\[nativeTrackPlayer invalidate\];/);
    const native = extract(
      swift,
      /public func invalidate\(\) \{[\s\S]*?\n {4}\}/
    );
    expect(native).toMatch(/setHandledRemoteEvents\(\[\]\)/);
    expect(native).toMatch(/pendingListenerTask\.setPending\(false\)/);
    // A new module instance starts with no listeners.
    expect(swift).toMatch(
      /private var handledRemoteEvents: Set<String> = \[\]/
    );
  });
});

describe('iOS pending listener background task', () => {
  const task = repoFile('ios/Support/PendingListenerTask.swift');

  it('is capped at 5 seconds', () => {
    expect(task).toMatch(/init\(limit: TimeInterval = 5\)/);
    expect(task).toMatch(
      /DispatchQueue\.main\.asyncAfter\(deadline: \.now\(\) \+ limit, execute: timeout\)/
    );
  });

  it('ends the task in the expiration handler', () => {
    const begin = extract(task, /private func begin\(\) \{[\s\S]*?\n {4}\}/);
    expect(begin).toMatch(
      /beginBackgroundTask\(withName: "[^"]+"\) \{ \[weak self\] in[\s\S]*?UIApplication\.shared\.endBackgroundTask\(started\)/
    );
  });

  it('ends the task when the listener settles', () => {
    expect(task).toMatch(
      /if pending \{\s*self\?\.begin\(\)\s*\} else \{\s*self\?\.end\(\)\s*\}/
    );
  });
});
