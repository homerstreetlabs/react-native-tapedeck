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
