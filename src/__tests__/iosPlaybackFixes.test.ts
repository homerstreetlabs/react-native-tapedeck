// Source-level pins for a batch of iOS playback fixes.
//
// The behaviour lives in Swift, which this suite cannot compile or run.
// Following the convention of `iosNextPreviousCommandsSkip.test.ts`,
// these assert on the source so a later refactor that drops one of the
// guards fails loudly here rather than silently on a device.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

describe('remote command targets', () => {
  const controller = repoFile(
    'ios/Vendor/SwiftAudioEx/RemoteCommandController/RemoteCommandController.swift'
  );

  it('never passes an optional token to removeTarget', () => {
    // `removeTarget(nil)` clears every target on the shared command,
    // including ones the host app registered.
    expect(controller).not.toMatch(/removeTarget\(commandTargetPointers\[/);
    expect(controller).toMatch(
      /guard let token = commandTargetPointers\.removeValue\(forKey: id\) else \{ return \}/
    );
    expect(controller).toMatch(/remoteCommand\.removeTarget\(token\)/);
  });

  it('removes its own targets on teardown and re-registers afterwards', () => {
    const fn = controller.match(
      /public func removeAllTargets\(\)[\s\S]*?\n {4}\}/m
    );
    expect(fn).not.toBeNull();
    // Clearing the list is what lets the next enable() re-register.
    expect(fn![0]).toMatch(/self\.enabledCommands = \[\]/);
    expect(fn![0]).toMatch(/self\.disable\(commands: commands\)/);

    const tp = repoFile('ios', 'TrackPlayer.swift');
    const deinit = tp.match(/deinit \{[\s\S]*?\n {4}\}/m);
    expect(deinit).not.toBeNull();
    expect(deinit![0]).toMatch(
      /player\.remoteCommandController\.removeAllTargets\(\)/
    );
  });
});
