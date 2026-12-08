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

  it('drops common metadata raised for an item that was replaced', () => {
    // It is collected a dispatch late. Without the check, the previous
    // item's title is merged into the new track at the same index.
    const collector = serviceKt().match(
      /event\.onCommonMetadata\.collect \{[\s\S]*?mergeStreamMetadataIntoActiveTrack/
    );
    expect(collector).not.toBeNull();
    expect(collector![0]).toMatch(
      /if \(it != player\.exoPlayer\.mediaMetadata\) return@collect[\s\S]*MetadataAdapter\.fromMediaMetadata\(it\)/
    );
  });
});

describe('Android remote jump interval', () => {
  it('every jump emit goes through one helper', () => {
    const src = serviceKt();
    // Media keys, the notification buttons (via the forwarding player's
    // seekForward/seekBack) and session commands all use remoteJump.
    expect(src).not.toMatch(/emit\(MusicEvents\.BUTTON_JUMP_FORWARD\)/);
    expect(src).not.toMatch(/emit\(MusicEvents\.BUTTON_JUMP_BACKWARD\)/);
    expect(src).toMatch(
      /MediaSessionCallback\.FORWARD -> remoteJump\(forward = true\)/
    );
    expect(src).toMatch(
      /MediaSessionCallback\.REWIND -> remoteJump\(forward = false\)/
    );
    expect(
      src.match(
        /KEYCODE_MEDIA_FAST_FORWARD[\s\S]*?remoteJump\(forward = true\)/
      )
    ).not.toBeNull();
    expect(
      src.match(/KEYCODE_MEDIA_REWIND[\s\S]*?remoteJump\(forward = false\)/)
    ).not.toBeNull();
  });

  it('keeps fractional seconds and falls back to 15 s', () => {
    const src = serviceKt();
    const fn = src.match(/fun jumpIntervalSeconds[\s\S]*?\n {4}\}/);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/interval <= 0\.0/);
    expect(src).toMatch(/val interval = jumpIntervalSeconds\(forward\)/);
    expect(src).toMatch(/putDouble\("interval", interval\)/);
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

  it('places back buttons left and forward buttons right', () => {
    // A custom layout fills a controller's slots in list order, so Next
    // alone showed where Previous belongs. Slotted media button
    // preferences make the session reserve the right slot.
    const src = buttonsKt();
    for (const [button, slot] of [
      ['JUMP_BACKWARD', 'SLOT_BACK'],
      ['JUMP_FORWARD', 'SLOT_FORWARD'],
      ['PREVIOUS', 'SLOT_BACK'],
      ['NEXT', 'SLOT_FORWARD'],
    ]) {
      expect(src).toMatch(
        new RegExp(`${button}\\([^)]*slot = CommandButton\\.${slot},`)
      );
    }
    expect(src).toMatch(/\.setSlots\(slot\)/);
    const service = serviceKt();
    expect(service).not.toMatch(/setCustomLayout\(/);
    expect(service).toMatch(/\.setMediaButtonPreferences\(customLayout\)/);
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
      /mediaSession\.setMediaButtonPreferences\(controller, customLayout\)/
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

describe('Android Windows-1252 repair for stream metadata', () => {
  const cp1252Kt = () => repoFile(ANDROID, 'audioplayer/utils/Cp1252.kt');

  // Windows-1252 for bytes 0x80–0x9F; null = undefined byte, left as is.
  const EXPECTED: (string | null)[] = [
    '€',
    null,
    '‚',
    'ƒ',
    '„',
    '…',
    '†',
    '‡',
    'ˆ',
    '‰',
    'Š',
    '‹',
    'Œ',
    null,
    'Ž',
    null,
    null,
    '‘',
    '’',
    '“',
    '”',
    '•',
    '–',
    '—',
    '˜',
    '™',
    'š',
    '›',
    'œ',
    null,
    'ž',
    'Ÿ',
  ];

  /** The 32 table entries, read from the Kotlin source. */
  const kotlinTable = (): (string | null)[] => {
    const body = cp1252Kt().match(/TABLE = charArrayOf\(([\s\S]*?)\n {4}\)/);
    expect(body).not.toBeNull();
    const entries = [...body![1]!.matchAll(/'\\u([0-9A-Fa-f]{4})'/g)].map((m) =>
      String.fromCharCode(parseInt(m[1]!, 16))
    );
    return entries.map((c) => (c === '\u0000' ? null : c));
  };

  /** Same algorithm as Cp1252.repair, driven by the Kotlin table. */
  const repair = (value: string, table: (string | null)[]): string => {
    const chars = [...value];
    if (chars.some((c) => c.charCodeAt(0) > 0xff)) return value;
    const isC1 = (c: string) =>
      c.charCodeAt(0) >= 0x80 && c.charCodeAt(0) <= 0x9f;
    if (!chars.some(isC1)) return value;
    return chars
      .map((c) => (isC1(c) ? (table[c.charCodeAt(0) - 0x80] ?? c) : c))
      .join('');
  };

  it('pins the Windows-1252 table for 0x80–0x9F', () => {
    expect(kotlinTable()).toEqual(EXPECTED);
  });

  it('only remaps strings that look like a Latin-1 mis-decode', () => {
    const fn = cp1252Kt().match(
      /fun repair\(value: String\?\): String\?[\s\S]*?\n {4}\}/
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/if \(c > '\\u00FF'\) return value/);
    expect(fn![0]).toMatch(/if \(!hasC1\) return value/);
    expect(fn![0]).toMatch(/if \(mapped == '\\u0000'\) c else mapped/);
  });

  it('repairs typical station titles and leaves good text alone', () => {
    const table = kotlinTable();
    expect(repair('Don\u0092t Stop \u0096 Live', table)).toBe(
      'Don’t Stop – Live'
    );
    expect(repair('\u0093Caf\u00e9\u0094 \u0080 5', table)).toBe('“Café” € 5');
    // Undefined bytes stay put.
    expect(repair('a\u0081b\u009dc', table)).toBe('a\u0081b\u009dc');
    // Already-correct text (chars above U+00FF) is untouched, even with C1.
    expect(repair('Don’t \u0096', table)).toBe('Don’t \u0096');
    // Plain Latin-1 without C1 characters is untouched.
    expect(repair('Café Müller', table)).toBe('Café Müller');
    // Idempotent.
    const once = repair('It\u0092s', table);
    expect(repair(once, table)).toBe(once);
  });

  it('is applied wherever ICY and stream titles reach JS', () => {
    const adapter = repoFile(ANDROID, 'audioplayer/model/MetadataAdapter.kt');
    expect(adapter).toMatch(/Cp1252\.repair\(entry\.name\)/);
    expect(adapter).toMatch(/Cp1252\.repair\(entry\.title\)/);
    expect(adapter).toMatch(/Cp1252\.repair\(entry\.url\)/);
    expect(adapter).toMatch(
      /metadata\.title\?\.let \{ putString\("title", Cp1252\.repair\(/
    );
    expect(adapter).toMatch(
      /metadata\.artist\?\.let \{ putString\("artist", Cp1252\.repair\(/
    );

    const playback = repoFile(ANDROID, 'audioplayer/model/PlaybackMetadata.kt');
    const icy = playback.match(
      /is IcyInfo -> \{[\s\S]*?return PlaybackMetadata/
    );
    expect(icy).not.toBeNull();
    // Repaired before the " - " artist/title split.
    expect(icy![0].indexOf('Cp1252.repair(entry.title)')).toBeLessThan(
      icy![0].indexOf('indexOf(" - ")')
    );

    const svc = serviceKt();
    expect(svc).toMatch(/Cp1252\.repair\(title\)/);
    expect(svc).toMatch(/Cp1252\.repair\(common\.getString\("title"\)\)/);
  });
});

describe('Android live position never runs backwards', () => {
  it('reports a high-water mark for live items only', () => {
    const fn = kotlinFn(serviceKt(), 'reportedPositionMs');
    expect(fn).toMatch(/if \(!player\.isCurrentMediaItemLive\)/);
    expect(fn).toMatch(/if \(raw > liveHighWaterMs\) liveHighWaterMs = raw/);
    expect(fn).toMatch(/return liveHighWaterMs/);
  });

  it('feeds both progress events and getProgress', () => {
    const src = serviceKt();
    expect(src).toMatch(
      /putDouble\(POSITION_KEY, reportedPositionMs\(\)\.toSeconds\(\)\)/
    );
    expect(src).toMatch(
      /fun getPositionInSeconds\(\): Double = reportedPositionMs\(\)\.toSeconds\(\)/
    );
  });

  it.each([
    'seekTo',
    'seekBy',
    'seekToLiveEdge',
    'skip',
    'skipToNext',
    'skipToPrevious',
    'stop',
    'clear',
  ])('%s resets the high-water mark', (name) => {
    expect(kotlinFn(serviceKt(), name)).toMatch(/resetLivePosition\(\)/);
  });

  it('resets on seek events and item transitions', () => {
    const src = serviceKt();
    expect(src).toMatch(
      /positionChanged\.collect \{\s*if \(it is PositionChangedReason\.SEEK \|\| it is PositionChangedReason\.SEEK_FAILED\) \{\s*resetLivePosition\(\)/
    );
    expect(src).toMatch(
      /audioItemTransition\.collect \{\s*resetLivePosition\(\)/
    );
  });
});

describe('Android clearCache() without a configured cache', () => {
  const cacheKt = () =>
    repoFile(ANDROID, 'audioplayer/cache/AudioCacheManager.kt');

  it('deletes the on-disk cache instead of returning early', () => {
    const fn = cacheKt().match(/fun clear\(context: Context\)[\s\S]*?\n {4}\}/);
    expect(fn).not.toBeNull();
    expect(fn![0]).not.toMatch(/simpleCache \?: return/);
    expect(fn![0]).toMatch(/File\(appContext\.cacheDir, DEFAULT_SUBDIR\)/);
    expect(fn![0]).toMatch(/SimpleCache\.delete\(dir, db\)/);
    expect(fn![0]).toMatch(/StandaloneDatabaseProvider\(appContext\)/);
    expect(fn![0]).toMatch(/db\.close\(\)/);
  });

  it('shares the lock with configure()', () => {
    const src = cacheKt();
    expect(src).toMatch(/@Synchronized\s*\n\s*fun clear\(context: Context\)/);
    expect(src).toMatch(/@Synchronized\s*\n\s*fun configure\(/);
  });

  it('the module passes a context', () => {
    expect(moduleKt()).toMatch(/AudioCacheManager\.clear\(context\)/);
  });
});

describe('Android prefetch()', () => {
  const cacheKt = () =>
    repoFile(ANDROID, 'audioplayer/cache/AudioCacheManager.kt');
  const prefetchFn = () => {
    const fn = cacheKt().match(
      /fun prefetch\(url: String, cacheKey: String\)[\s\S]*?\n {4}\}/
    );
    expect(fn).not.toBeNull();
    return fn![0];
  };

  it('matches the spec: downloads the URL and stores it under the cache key', () => {
    expect(moduleKt()).toMatch(
      /override fun prefetch\(url: String, cacheKey: String, callback: Promise\)/
    );
    expect(moduleKt()).toMatch(/AudioCacheManager\.prefetch\(url, cacheKey\)/);
    const fn = prefetchFn();
    expect(fn).toMatch(/\.setUri\(uri\)/);
    expect(fn).toMatch(/\.setKey\(cacheKey\)/);
    expect(fn).toMatch(/getCachedSpans\(cacheKey\)/);
  });

  it('cancels a response without a length once bytes arrive', () => {
    const fn = prefetchFn();
    expect(fn).toMatch(
      /newBytesCached > 0 && requestLength == C\.LENGTH_UNSET\.toLong\(\)/
    );
    expect(fn).toMatch(/writer\.cancel\(\)/);
    expect(fn).toMatch(/cache\.removeResource\(cacheKey\)/);
    expect(fn).toMatch(/throw IllegalStateException/);
  });
});

describe('Android debug logging', () => {
  it('plants the debug tree once per process, only for debuggable apps', () => {
    const src = serviceKt();
    const onCreate = kotlinFn(src, 'onCreate');
    expect(onCreate).toMatch(/if \(claimDebugLogTree\(\)\) Timber\.plant\(/);

    const fn = kotlinFn(src, 'claimDebugLogTree');
    expect(fn).toMatch(/if \(debugLogTreePlanted\) return false/);
    expect(fn).toMatch(/debugLogTreePlanted = true/);
    expect(fn).toMatch(/ApplicationInfo\.FLAG_DEBUGGABLE\) != 0/);
    expect(src).toMatch(/private var debugLogTreePlanted = false/);
    // Only one place plants a tree.
    expect(src.match(/Timber\.plant\(/g)).toHaveLength(1);
  });

  it('logs through Timber instead of print()', () => {
    expect(serviceKt()).not.toMatch(/\bprint\(/);
  });
});

describe('Android PlaybackActiveTrackChanged', () => {
  it('maps every transition reason to the shared reason strings', () => {
    const fn = kotlinFn(serviceKt(), 'activeTrackChangedReason');
    expect(fn).toMatch(/AudioItemTransitionReason\.AUTO -> "auto"/);
    expect(fn).toMatch(
      /AudioItemTransitionReason\.SEEK_TO_ANOTHER_AUDIO_ITEM -> "seek"/
    );
    expect(fn).toMatch(/AudioItemTransitionReason\.REPEAT -> "repeat"/);
    expect(fn).toMatch(
      /AudioItemTransitionReason\.QUEUE_CHANGED -> "playlistChanged"/
    );
  });

  it('every reason string is part of the JS type', () => {
    const ts = repoFile(
      'src/interfaces/events/PlaybackActiveTrackChangedEvent.ts'
    );
    for (const r of ['auto', 'seek', 'repeat', 'playlistChanged']) {
      expect(ts).toMatch(new RegExp(`\\| '${r}'`));
    }
  });

  it('emits on repeat-one loops too', () => {
    const src = serviceKt();
    expect(src).not.toMatch(/if \(it !is AudioItemTransitionReason\.REPEAT\)/);
    expect(src).toMatch(
      /audioItemTransition\.collect \{[\s\S]*?emitPlaybackTrackChangedEvents\(\s*it,/
    );
  });

  it('reports the previously active track, not the timeline neighbour', () => {
    const src = serviceKt();
    const fn = kotlinFn(src, 'emitPlaybackTrackChangedEvents');
    expect(src).not.toMatch(/player\.previousIndex/);
    expect(fn).toMatch(/bundle\.putString\("reason"/);
    expect(fn).toMatch(/val previous = lastActiveTrack/);
    expect(fn).toMatch(/queue\.indexOfFirst \{ it === previous \}/);
    // lastTrack is sent even when the queue is now empty.
    expect(fn.indexOf('putBundle("lastTrack"')).toBeLessThan(
      fn.indexOf('val current = queue.getOrNull(index)')
    );
    expect(fn).toMatch(/lastActiveTrack = current/);
    expect(fn).toMatch(
      /lastActiveIndex = if \(current != null\) index else null/
    );
  });

  it('the Cast resync carries a reason', () => {
    const fn = kotlinFn(moduleKt(), 'refreshActiveTrackEvent');
    expect(fn).toMatch(/putString\("reason", "playlistChanged"\)/);
  });

  it('the end-of-track sleep timer counts repeat-one loops, as iOS does', () => {
    expect(moduleKt()).not.toMatch(
      /if \(reason is AudioItemTransitionReason\.REPEAT\) return@collect/
    );
  });

  it('the end-of-track sleep timer skips the replayed transition', () => {
    const fn = kotlinFn(moduleKt(), 'armEndOfTrackTimer');
    expect(fn).toMatch(
      /transitions\.drop\(transitions\.replayCache\.size\)\.collect/
    );
  });

  it('documents the reason field', () => {
    const md = repoFile('docs/docs/api/events.md');
    const section = md.match(/### `PlaybackActiveTrackChanged`[\s\S]*?\n### /);
    expect(section).not.toBeNull();
    for (const r of ['auto', 'seek', 'repeat', 'playlistChanged']) {
      expect(section![0]).toMatch(new RegExp(`\\| \`${r}\` \\|`));
    }
  });
});

describe('Android media3 dependency', () => {
  it('pins every media3 artifact to the same 1.11.1 release', () => {
    const gradle = repoFile('android/build.gradle');
    const versions = [
      ...gradle.matchAll(/"androidx\.media3:media3-[a-z-]+:([^"]+)"/g),
    ].map((m) => m[1]);
    expect(versions.length).toBeGreaterThan(0);
    expect(new Set(versions)).toEqual(new Set(['1.11.1']));
  });

  it('defaults to a compileSdk the media3 AARs accept', () => {
    // media3 1.11 publishes minCompileSdk=36 in its AAR metadata.
    expect(repoFile('android/gradle.properties')).toMatch(
      /TrackPlayer_compileSdkVersion=36/
    );
    expect(repoFile('example/android/build.gradle')).toMatch(
      /compileSdkVersion = 36/
    );
  });
});

describe('Android play after the queue ended', () => {
  const player = () =>
    repoFile(ANDROID, 'kotlinaudio/players/BaseAudioPlayer.kt');

  it('play() restarts an ended item from its default position', () => {
    const src = player();
    expect(src).toMatch(
      /val hasEnded: Boolean\s*get\(\) = exoPlayer\.playbackState == Player\.STATE_ENDED/
    );
    const fn = kotlinFn(src, 'play');
    expect(fn).toMatch(/\|\| hasEnded/);
    const restart = fn.indexOf('seekToDefaultPosition()');
    expect(restart).toBeGreaterThan(-1);
    expect(fn.indexOf('exoPlayer.play()')).toBeGreaterThan(restart);
  });

  it('setting playWhenReady to true after the end goes through play()', () => {
    const prop = player().match(/var playWhenReady: Boolean[\s\S]*?\n {8}\}/m);
    expect(prop).not.toBeNull();
    expect(prop![0]).toMatch(
      /if \(value && \(playerState == AudioPlayerState\.STOPPED \|\| hasEnded\)\) \{\s*play\(\)/
    );
  });
});
