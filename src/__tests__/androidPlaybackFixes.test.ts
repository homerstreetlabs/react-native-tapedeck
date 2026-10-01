// Source-level pins for a batch of Android playback fixes.
//
// The behaviour lives in Kotlin, which this suite cannot compile or run.
// Following the convention of `mediaMetadataChanged.test.ts`, these tests
// read the native source and fail loudly if a later refactor drops one
// of the guards.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

const ANDROID = 'android/src/main/java/com/anojht';
const moduleKt = () => repoFile(ANDROID, 'audioplayer/module/MusicModule.kt');
const serviceKt = () =>
  repoFile(ANDROID, 'audioplayer/service/MusicService.kt');

/** Body of `override fun <name>(` up to the next top-level member. */
const kotlinFn = (src: string, name: string): string => {
  const match = src.match(
    new RegExp(`(?:override )?fun ${name}\\([\\s\\S]*?\\n {4}\\}\\n`, 'm')
  );
  expect(match).not.toBeNull();
  return match![0];
};

describe('Android crash hardening', () => {
  it('launchInScope catches failures and rejects the promise', () => {
    const fn = kotlinFn(moduleKt(), 'launchInScope');
    expect(fn).toMatch(/promise: Promise\? = null/);
    expect(fn).toMatch(/catch \(cancellation: CancellationException\)/);
    expect(fn).toMatch(/throw cancellation/);
    expect(fn).toMatch(/catch \(throwable: Throwable\)/);
    expect(fn).toMatch(/promise\.reject\(/);
  });

  it('every promise-returning call hands its promise to launchInScope', () => {
    const src = moduleKt();
    // A bare `= launchInScope {` on a promise method would leave the
    // promise pending forever if the body throws.
    expect(src).not.toMatch(/(callback|promise): Promise\) = launchInScope \{/);
    expect(src).not.toMatch(/\n {4}\) = launchInScope \{/);
  });

  it('skip validates the index before writing the mirror', () => {
    const fn = kotlinFn(moduleKt(), 'skip');
    const guard = fn.indexOf('INDEX_OUT_OF_BOUNDS');
    const mirror = fn.indexOf('mirroredActiveTrackIndex =');
    expect(guard).toBeGreaterThan(-1);
    expect(mirror).toBeGreaterThan(guard);
  });

  it('move validates both indexes like iOS', () => {
    const fn = kotlinFn(moduleKt(), 'move');
    expect(fn).toMatch(/fromIndex\.toInt\(\) >= musicService\.tracks\.size/);
    expect(fn).toMatch(/toIndex < 0/);
    expect(fn).toMatch(/INDEX_OUT_OF_BOUNDS/);
  });

  it('remove does not parse indexes through toString()', () => {
    const fn = kotlinFn(moduleKt(), 'remove');
    expect(fn).not.toMatch(/toString\(\)\.toInt\(\)/);
    expect(fn).toMatch(/as\? Number/);
  });

  it('uses the same out-of-bounds code as iOS', () => {
    expect(moduleKt()).toMatch(/INDEX_OUT_OF_BOUNDS = "index_out_of_bounds"/);
    expect(repoFile('ios', 'TrackPlayer.swift')).toMatch(
      /reject\("index_out_of_bounds"/
    );
  });

  it('unknown capability ordinals are skipped, not indexed', () => {
    const src = serviceKt();
    expect(src).not.toMatch(/Capability\.entries\[/);
    expect(src).toMatch(/Capability\.entries\.getOrNull\(/);
  });
});

describe('Android reset() ordering', () => {
  it('stops and clears without suspending in between', () => {
    // A suspension here lets later non-awaited calls (setQueue, add,
    // play) run before clear() and get wiped by it.
    const fn = kotlinFn(moduleKt(), 'reset');
    expect(fn).not.toMatch(/delay\(/);
    expect(fn).toMatch(/musicService\.stop\(\)\s*\n\s*musicService\.clear\(\)/);
  });
});

describe('Android remote jump interval', () => {
  it('every jump emit goes through one helper', () => {
    const src = serviceKt();
    // Media keys, the notification buttons (via the forwarding player's
    // seekForward/seekBack) and session commands all use emitJump.
    expect(src).not.toMatch(/emit\(MusicEvents\.BUTTON_JUMP_FORWARD\)/);
    expect(src).not.toMatch(/emit\(MusicEvents\.BUTTON_JUMP_BACKWARD\)/);
    expect(src).toMatch(
      /MediaSessionCallback\.FORWARD -> emitJump\(forward = true\)/
    );
    expect(src).toMatch(
      /MediaSessionCallback\.REWIND -> emitJump\(forward = false\)/
    );
    expect(
      src.match(/KEYCODE_MEDIA_FAST_FORWARD[\s\S]*?emitJump\(forward = true\)/)
    ).not.toBeNull();
    expect(
      src.match(/KEYCODE_MEDIA_REWIND[\s\S]*?emitJump\(forward = false\)/)
    ).not.toBeNull();
  });

  it('keeps fractional seconds and falls back to 15 s', () => {
    const src = serviceKt();
    const fn = src.match(/fun jumpIntervalSeconds[\s\S]*?\n {4}\}/);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/interval <= 0\.0/);
    expect(src).toMatch(
      /putDouble\("interval", jumpIntervalSeconds\(forward\)\)/
    );
    expect(src).not.toMatch(/putInt\("interval"/);
    expect(src).toMatch(/DEFAULT_JUMP_INTERVAL = 15\.0/);
  });
});

describe('Android notification buttons', () => {
  const buttonsKt = () =>
    repoFile(ANDROID, 'kotlinaudio/models/CustomCommandButton.kt');

  it('maps previous and next to their own capabilities', () => {
    const src = buttonsKt();
    expect(src).toMatch(
      /PREVIOUS\(\s*customAction = "PREVIOUS",\s*capability = Capability\.SKIP_TO_PREVIOUS/
    );
    expect(src).toMatch(
      /NEXT\(\s*customAction = "NEXT",\s*capability = Capability\.SKIP_TO_NEXT/
    );
  });

  it.each([
    ['forwardIcon', 'SKIP_FORWARD'],
    ['backwardIcon', 'SKIP_BACK'],
  ])('%s uses numbered icons for 5/10/15/30 s', (fn, icon) => {
    const body = buttonsKt().match(
      new RegExp(`fun ${fn}\\(seconds: Double\\)[\\s\\S]*?\\n {8}\\}`)
    );
    expect(body).not.toBeNull();
    for (const s of [5, 10, 15, 30]) {
      expect(body![0]).toMatch(
        new RegExp(`${s}\\.0 -> CommandButton\\.ICON_${icon}_${s}\\b`)
      );
    }
    expect(body![0]).toMatch(
      new RegExp(`else -> CommandButton\\.ICON_${icon}\\n`)
    );
  });

  it('builds the layout from the configured intervals', () => {
    expect(serviceKt()).toMatch(
      /c\.commandButton\(forwardInterval, backwardInterval\)/
    );
  });

  it('updates every controller onConnect serves, not only the notification', () => {
    const fn = kotlinFn(serviceKt(), 'updateOptions');
    expect(fn).toMatch(/mediaSession\.connectedControllers/);
    expect(fn).toMatch(/receivesCustomLayout\(controller\)/);
    expect(fn).toMatch(
      /mediaSession\.setCustomLayout\(controller, customLayout\)/
    );
    expect(fn).not.toMatch(/mediaNotificationControllerInfo!!/);
    const check = serviceKt().match(
      /fun receivesCustomLayout[\s\S]*?isAutoCompanionController/
    );
    expect(check).not.toBeNull();
    expect(check![0]).toMatch(/isMediaNotificationController/);
    expect(check![0]).toMatch(/isAutomotiveController/);
  });

  it('drops the unused forward/rewind drawables', () => {
    const drawables = path.join(
      __dirname,
      '..',
      '..',
      'android/src/main/res/drawable'
    );
    expect(fs.existsSync(path.join(drawables, 'forward.xml'))).toBe(false);
    expect(fs.existsSync(path.join(drawables, 'rewind.xml'))).toBe(false);
  });
});

describe('Android calls made while setupPlayer binds', () => {
  it('waits for an in-progress bind instead of rejecting', () => {
    const fn = kotlinFn(moduleKt(), 'verifyServiceBoundOrReject');
    expect(moduleKt()).toMatch(
      /private suspend fun verifyServiceBoundOrReject/
    );
    expect(fn).toMatch(/val pendingBind = serviceBind/);
    expect(fn).toMatch(
      /withTimeoutOrNull\(SERVICE_BIND_TIMEOUT_MS\) \{ pendingBind\.await\(\) \}/
    );
    // Calls queued before the bind finished must not be overtaken.
    expect(fn).toMatch(/while \(bindWaiters > 0\) yield\(\)/);
    expect(fn).toMatch(/"player_not_initialized"/);
    expect(moduleKt()).toMatch(/SERVICE_BIND_TIMEOUT_MS = 10_000L/);
  });

  it('setupPlayer opens the bind and fails it when binding fails', () => {
    const fn = kotlinFn(moduleKt(), 'setupPlayer');
    expect(fn).toMatch(/serviceBind = bind/);
    expect(fn).toMatch(/bind\.completeExceptionally\(exception\)/);
  });

  it('the service connection completes the bind', () => {
    const fn = kotlinFn(moduleKt(), 'onServiceConnected');
    expect(fn).toMatch(/serviceBind\?\.complete\(Unit\)/);
    // After the setupPlayer promises resolve.
    expect(fn.indexOf('serviceBind?.complete(Unit)')).toBeGreaterThan(
      fn.indexOf('pendingSetupPromises.forEach { it.resolve(null) }')
    );
  });

  it('sync getters still throw before the player is set up', () => {
    // They run on the JS thread and must not block on the bind.
    const fn = kotlinFn(moduleKt(), 'getProgress');
    expect(fn).toMatch(/if \(!isServiceBound\)/);
    expect(fn).not.toMatch(/await|runBlocking/);
  });
});
