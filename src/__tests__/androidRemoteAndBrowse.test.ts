// Source-level pins for Android remote command routing, the listener wake
// lock, Android Auto browse extras and styles, and queue and cache fixes.
//
// The behaviour lives in Kotlin, which this suite cannot compile or run.
// The example app's `android-*` scenarios exercise it on a device; these
// tests fail loudly if a later refactor drops one of the pieces.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

const ANDROID = 'android/src/main/java/com/homerstreetlabs';
const serviceKt = () => repoFile(ANDROID, 'tapedeck/service/MusicService.kt');
const moduleKt = () => repoFile(ANDROID, 'tapedeck/module/MusicModule.kt');
const listenersKt = () =>
  repoFile(ANDROID, 'tapedeck/service/JsRemoteListeners.kt');
const storeKt = () => repoFile(ANDROID, 'tapedeck/auto/BrowseStore.kt');
const extrasKt = () => repoFile(ANDROID, 'tapedeck/auto/BrowseExtras.kt');
const browserKt = () =>
  repoFile(ANDROID, 'tapedeck/auto/RNTapedeckBrowserService.kt');

/** Body of `fun <name>(` up to the end of the member. */
const kotlinFn = (src: string, name: string): string => {
  const match = src.match(
    new RegExp(
      `(?:override |private |internal )*fun ${name}\\([\\s\\S]*?\\n {4}\\}\\n`,
      'm'
    )
  );
  expect(match).not.toBeNull();
  return match![0];
};

/** Body of `fun <name>(` declared one class deeper, up to its end. */
const nestedFn = (src: string, name: string): string => {
  const match = src.match(
    new RegExp(
      `(?:override |private |internal )*fun ${name}\\([\\s\\S]*?\\n {8}\\}\\n`,
      'm'
    )
  );
  expect(match).not.toBeNull();
  return match![0];
};

describe('Android remote commands without a JS listener', () => {
  it('JS gets a command only when it listens for it; otherwise it runs natively', () => {
    const fn = kotlinFn(serviceKt(), 'deliver');
    expect(fn).toMatch(
      /if \(native == null \|\| event in JsRemoteListeners\.events\) \{\s*emit\(event, data\)/
    );
    expect(fn).toMatch(/else if \(::player\.isInitialized\) \{\s*native\(\)/);
  });

  it('each transport command has a native action', () => {
    const src = serviceKt();
    const routes: [string, string, string][] = [
      ['remotePlay', 'BUTTON_PLAY', 'connectedCast()?.play() ?: play()'],
      ['remotePause', 'BUTTON_PAUSE', 'connectedCast()?.pause() ?: pause()'],
      ['remoteStop', 'BUTTON_STOP', 'stop()'],
      ['remoteNext', 'BUTTON_SKIP_NEXT', 'skipToNext()'],
      ['remotePrevious', 'BUTTON_SKIP_PREVIOUS', 'skipToPrevious()'],
    ];
    for (const [name, event, action] of routes) {
      const fn = kotlinFn(src, name);
      expect(fn).toContain(`remoteCommand(MusicEvents.${event})`);
      expect(fn).toContain(action);
    }
    // A skip the player makes while casting is handed to the receiver.
    expect(kotlinFn(src, 'remoteNext')).toContain('followSkipOnCast()');
    expect(kotlinFn(src, 'remotePrevious')).toContain('followSkipOnCast()');
    expect(kotlinFn(src, 'remoteJump')).toMatch(/player\.seekBy\(/);
    expect(kotlinFn(src, 'remoteSeek')).toMatch(/seekTo\(/);
    const skip = kotlinFn(src, 'remoteSkip');
    expect(skip).toMatch(/index < 0 \|\| index >= player\.items\.size/);
    expect(skip).toMatch(/skip\(index\)/);
  });

  it('play-pause without its listener becomes remote-play or remote-pause', () => {
    const fn = kotlinFn(serviceKt(), 'remotePlayPause');
    expect(fn).toMatch(/Util\.shouldShowPlayButton\(player\.exoPlayer\)/);
    expect(fn).toMatch(
      /deliver\(MusicEvents\.BUTTON_PLAY, null\) \{ cast\?\.play\(\) \?: play\(\) \}/
    );
    expect(fn).toMatch(
      /deliver\(MusicEvents\.BUTTON_PAUSE, null\) \{ cast\?\.pause\(\) \?: pause\(\) \}/
    );
  });

  it('media keys and session commands all go through the router', () => {
    const src = serviceKt();
    for (const [key, helper] of [
      ['KEYCODE_MEDIA_PLAY_PAUSE', 'remotePlayPause'],
      ['KEYCODE_MEDIA_PLAY', 'remotePlay'],
      ['KEYCODE_MEDIA_PAUSE', 'remotePause'],
      ['KEYCODE_MEDIA_STOP', 'remoteStop'],
      ['KEYCODE_MEDIA_NEXT', 'remoteNext'],
      ['KEYCODE_MEDIA_PREVIOUS', 'remotePrevious'],
    ]) {
      expect(src).toMatch(
        new RegExp(`KeyEvent\\.${key} -> \\{\\s*${helper}\\(\\)`)
      );
    }
    for (const [command, helper] of [
      ['PLAY', 'remotePlay()'],
      ['PAUSE', 'remotePause()'],
      ['NEXT', 'remoteNext()'],
      ['PREVIOUS', 'remotePrevious()'],
      ['STOP', 'remoteStop()'],
    ]) {
      expect(src).toContain(`MediaSessionCallback.${command} -> ${helper}`);
    }
    expect(src).toContain(
      'is MediaSessionCallback.SKIP -> remoteSkip(it.index, it.positionMs)'
    );
    // Transport events are only emitted by the router.
    expect(src).not.toMatch(
      /emit\(MusicEvents\.BUTTON_(PLAY|PAUSE|STOP|SKIP_NEXT|SKIP_PREVIOUS|SEEK_TO|SKIP|PLAY_PAUSE)\b/
    );
  });

  it('JS reports its listeners, and a reload forgets them', () => {
    const module = moduleKt();
    expect(kotlinFn(module, 'setHandledRemoteEvents')).toMatch(
      /JsRemoteListeners\.report\(events\)/
    );
    expect(kotlinFn(module, 'invalidate')).toMatch(
      /JsRemoteListeners\.reset\(\)[\s\S]*super\.invalidate\(\)/
    );
    const listeners = listenersKt();
    expect(listeners).toMatch(
      /@Volatile\s+var events: Set<String> = emptySet\(\)/
    );
    expect(listeners).toMatch(/@Volatile\s+var reported: Boolean = false/);
  });
});

describe('Android commands while JS is not running', () => {
  it('holds a command that finds no queue until JS reports, and starts JS', () => {
    const fn = kotlinFn(serviceKt(), 'remoteCommand');
    expect(fn).toMatch(
      /val queueEmpty = !::player\.isInitialized \|\| player\.exoPlayer\.mediaItemCount == 0/
    );
    expect(fn).toMatch(
      /heldCommands\.isEmpty\(\) && \(JsRemoteListeners\.reported \|\| !queueEmpty\)/
    );
    expect(fn).toMatch(/heldCommands\.size >= MAX_HELD_COMMANDS/);
    expect(fn).toMatch(
      /postDelayed\(releaseHeldCommandsRunnable, HOLD_FALLBACK_MS\)/
    );
    expect(fn).toMatch(/startPlaybackServiceTask\(\)/);
  });

  it('drops stale commands and waits while neither JS nor the player is up', () => {
    const fn = kotlinFn(serviceKt(), 'releaseHeldCommands');
    expect(fn).toMatch(/now - it\.heldAt >= HELD_COMMAND_TTL_MS/);
    expect(fn).toMatch(
      /!JsRemoteListeners\.reported && reactContext == null && !::player\.isInitialized/
    );
    expect(fn).toMatch(/commands\.forEach \{ deliver\(/);
  });

  it('delivers soon after the listeners arrive', () => {
    const src = serviceKt();
    expect(src).toMatch(
      /JsRemoteListeners\.addReportObserver\(onJsListenersReported\)/
    );
    expect(src).toMatch(
      /JsRemoteListeners\.removeReportObserver\(onJsListenersReported\)/
    );
    expect(src).toMatch(
      /postDelayed\(releaseHeldCommandsRunnable, LISTENERS_SETTLE_MS\)/
    );
    expect(src).toMatch(/MAX_HELD_COMMANDS = 8\b/);
    expect(src).toMatch(/HOLD_FALLBACK_MS = 5_000L/);
    expect(src).toMatch(/HELD_COMMAND_TTL_MS = 15_000L/);
  });

  it('a play with nothing to resume is reported and held', () => {
    const fn = kotlinFn(serviceKt(), 'onPlaybackResumption');
    expect(fn).toMatch(/isForPlayback: Boolean/);
    expect(fn).toMatch(/remoteCommand\(MusicEvents\.PLAYBACK_RESUME/);
    // A request that only asks what to show must not reach JS.
    expect(fn.indexOf('if (!isForPlayback ||')).toBeGreaterThan(-1);
    expect(fn.indexOf('if (!isForPlayback ||')).toBeLessThan(
      fn.indexOf('remoteCommand(MusicEvents.PLAYBACK_RESUME')
    );
    expect(fn).toMatch(/if \(!::player\.isInitialized\) remotePlay\(\)/);
    expect(fn).toMatch(/immediateFailedFuture/);
  });
});

describe('Android listener wake lock', () => {
  it('holds a dedicated, capped wake lock while a listener is pending', () => {
    const module = moduleKt();
    expect(module).toMatch(
      /LISTENER_WAKE_LOCK_TAG = "com\.homerstreetlabs\.tapedeck:listener"/
    );
    expect(module).toMatch(/LISTENER_WAKE_LOCK_TIMEOUT_MS = 5_000L/);
    expect(module).toMatch(/setReferenceCounted\(false\)/);
    const fn = kotlinFn(module, 'setListenerPending');
    expect(fn).toMatch(/lock\.acquire\(LISTENER_WAKE_LOCK_TIMEOUT_MS\)/);
    expect(fn).toMatch(/else if \(lock\.isHeld\) \{\s*lock\.release\(\)/);
    expect(kotlinFn(module, 'invalidate')).toMatch(
      /setListenerPending\(false\)/
    );
  });

  it('the library declares the wake lock permission', () => {
    expect(repoFile('android/src/main/AndroidManifest.xml')).toContain(
      'android.permission.WAKE_LOCK'
    );
  });
});

describe('Android Auto taps, voice search and queue items', () => {
  it('a tap on a browse item becomes remote-play-id with its extras', () => {
    const fn = kotlinFn(serviceKt(), 'onSetMediaItems');
    expect(fn).toMatch(
      /item\.mediaId\.isNotEmpty\(\) ->\s*MusicEvents\.BUTTON_PLAY_FROM_ID to Bundle\(\)/
    );
    expect(fn).toMatch(/putString\("id", item\.mediaId\)/);
    expect(fn).toMatch(
      /BrowseStore\.extrasFor\(this@MusicService, item\.mediaId, request\.extras\)/
    );
    expect(fn).toMatch(/putBundle\("extras", it\)/);
  });

  it('a voice search becomes remote-play-search', () => {
    const src = serviceKt();
    expect(kotlinFn(src, 'onSetMediaItems')).toMatch(
      /request\.searchQuery != null ->\s*MusicEvents\.BUTTON_PLAY_FROM_SEARCH to playFromSearchPayload\(request\)/
    );
    const payload = src.match(/fun playFromSearchPayload[\s\S]*?\n {4}\}\n/);
    expect(payload).not.toBeNull();
    expect(payload![0]).toMatch(
      /putString\("query", request\.searchQuery \?: ""\)/
    );
    for (const key of ['FOCUS', 'TITLE', 'ARTIST', 'ALBUM', 'PLAYLIST']) {
      expect(payload![0]).toContain(`MediaStore.EXTRA_MEDIA_${key}`);
    }
  });

  it('a tap on a queue item sends remote-skip', () => {
    const player = repoFile(ANDROID, 'kotlinaudio/players/BaseAudioPlayer.kt');
    expect(player).toMatch(
      /override fun seekToDefaultPosition\(mediaItemIndex: Int\)[\s\S]*?MediaSessionCallback\.SKIP\(mediaItemIndex\)/
    );
    expect(
      repoFile(ANDROID, 'kotlinaudio/models/MediaSessionCallback.kt')
    ).toMatch(
      /class SKIP\(val index: Int, val positionMs: Long = C\.TIME_UNSET\)/
    );
  });

  it('extras of a tapped item come from the request, this process or the snapshot', () => {
    const fn = kotlinFn(storeKt(), 'extrasFor');
    expect(fn).toMatch(/requestExtras\?\.getString\(BrowseExtras\.JSON_KEY\)/);
    expect(fn).toMatch(/sentExtras\[mediaId\]/);
    expect(fn).toMatch(/snapshotExtrasLocked\(mediaId\)/);
    expect(browserKt()).toMatch(/BrowseStore\.rememberExtras\(items\)/);
  });

  it('extras travel as JSON so strings like "007" stay strings', () => {
    const browser = kotlinFn(browserKt(), 'nodeToMediaItem');
    expect(browser).toMatch(
      /extras\.putString\(BrowseExtras\.JSON_KEY, BrowseExtras\.toJson\(it\)\.toString\(\)\)/
    );
    const extras = extrasKt();
    expect(extras).toMatch(/is String -> bundle\.putString\(key, value\)/);
    expect(extras).toMatch(/is Int -> bundle\.putInt\(key, value\)/);
  });
});

describe('Android Auto prepare and play requests', () => {
  const nowPlayingPlayer = () => {
    const match = serviceKt().match(
      /private inner class NowPlayingPlayer[\s\S]*?\n {4}\}\n/
    );
    expect(match).not.toBeNull();
    return match![0];
  };

  it('a request sends nothing by itself and waits for a play', () => {
    const fn = nestedFn(serviceKt(), 'onSetMediaItems');
    expect(fn).not.toMatch(/remoteCommand\(/);
    expect(fn).toMatch(
      /mediaRequest = MediaRequest\(event, data, SystemClock\.elapsedRealtime\(\)\)/
    );
    // An empty list leaves the queue as it is; the player drops the set.
    expect(fn).toMatch(
      /Futures\.immediateFuture\(\s*MediaSession\.MediaItemsWithStartPosition\(emptyList\(\), C\.INDEX_UNSET, C\.TIME_UNSET\)/
    );
    expect(repoFile(ANDROID, 'kotlinaudio/players/BaseAudioPlayer.kt')).toMatch(
      /override fun setMediaItems\(\s*mediaItems: MutableList<MediaItem>,\s*startIndex: Int,\s*startPositionMs: Long\s*\) \{\s*\/\/[^\n]*\n\s*return\s*\}/
    );
  });

  it('without a listener a request does nothing', () => {
    expect(nestedFn(serviceKt(), 'onSetMediaItems')).toMatch(
      /if \(JsRemoteListeners\.reported && event !in JsRemoteListeners\.events\) \{\s*mediaRequest = null\s*return Futures\.immediateFailedFuture/
    );
  });

  it('a play while a request waits sends the request instead of playing', () => {
    const player = nowPlayingPlayer();
    expect(player).toMatch(
      /override fun play\(\) \{\s*val request = waitingMediaRequest\(\) \?: return super\.play\(\)\s*mediaRequest = null\s*remoteCommand\(request\.event, request\.data\)\s*\}/
    );
    // The session prepares and restarts the player before it plays.
    expect(player).toMatch(
      /override fun prepare\(\) \{\s*if \(waitingMediaRequest\(\) == null\) super\.prepare\(\)\s*\}/
    );
    expect(player).toMatch(
      /override fun seekToDefaultPosition\(\) \{\s*if \(waitingMediaRequest\(\) == null\) super\.seekToDefaultPosition\(\)\s*\}/
    );
    expect(serviceKt()).toMatch(
      /MediaLibrarySession\.Builder\(this, NowPlayingPlayer\(fakePlayer\),/
    );
  });

  it('a request waits for a short time only', () => {
    const src = serviceKt();
    expect(src).toMatch(
      /fun waitingMediaRequest\(\): MediaRequest\? = mediaRequest\?\.takeIf \{\s*SystemClock\.elapsedRealtime\(\) - it\.madeAt < MEDIA_REQUEST_WAIT_MS\s*\}/
    );
    expect(src).toMatch(/MEDIA_REQUEST_WAIT_MS = 5_000L/);
  });

  it('a play for a waiting request is not also a resume', () => {
    expect(kotlinFn(serviceKt(), 'onPlaybackResumption')).toMatch(
      /if \(!isForPlayback \|\| waitingMediaRequest\(\) != null\) \{\s*return Futures\.immediateFailedFuture/
    );
  });
});

describe('Android media buttons that start the service', () => {
  it('the press that starts the service is handled once', () => {
    const fn = kotlinFn(serviceKt(), 'onStartCommand');
    // The first start hands its media button to the session, which calls
    // onMediaButtonEvent. Handling it here too would toggle twice.
    expect(fn.match(/onMediaKeyEvent\(/g)).toHaveLength(1);
    expect(fn).toMatch(
      /if \(!commandStarted\) \{[^}]*super\.onStartCommand\(intent, flags, startId\)\s*\} else if \(Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.TIRAMISU\) \{[^}]*onMediaKeyEvent\(intent\)\s*\}/
    );
    expect(nestedFn(serviceKt(), 'onMediaButtonEvent')).toMatch(
      /return onMediaKeyEvent\(intent\) \?: super\.onMediaButtonEvent\(/
    );
  });
});

describe('Android Auto reconnects', () => {
  // A car can bind the service and leave before JS calls setupPlayer. A
  // session left unreleased keeps its ID, and the next onCreate in the
  // process throws "Session ID must be unique".
  it('a service stopped before setupPlayer releases its session and placeholder player', () => {
    const fn = kotlinFn(serviceKt(), 'onDestroy');
    const release = fn.indexOf('mediaSession.release()');
    expect(release).toBeGreaterThan(-1);
    expect(release).toBeLessThan(fn.indexOf('if (::player.isInitialized)'));
    expect(fn).toMatch(
      /if \(::player\.isInitialized\) \{[^}]*player\.destroy\(\)\s*\} else \{\s*fakePlayer\.release\(\)\s*\}/
    );
  });

  it('a stopped service withdraws its session token from the browser service', () => {
    expect(kotlinFn(serviceKt(), 'onDestroy')).toMatch(
      /compatSessionToken = null/
    );
    expect(kotlinFn(browserKt(), 'attachSessionTokenIfReady')).toMatch(
      /val token = MusicService\.compatSessionToken \?: return/
    );
  });
});

describe('Android Auto list and grid styles', () => {
  it('maps the wire style onto the content style hints', () => {
    const src = extrasKt();
    expect(src).toContain(
      'MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_BROWSABLE'
    );
    expect(src).toContain(
      'MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_PLAYABLE'
    );
    expect(src).toContain(
      '"list" to MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM'
    );
    expect(src).toContain(
      '"grid" to MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM'
    );
  });

  it('the root style reaches only the root children', () => {
    // A car applies the root hints to every folder without its own.
    const fn = kotlinFn(extrasKt(), 'putChildrenStyle');
    expect(fn).toMatch(
      /style\[kind\] \?: if \(kind in rootStyle\) "list" else null/
    );
    expect(browserKt()).toMatch(
      /BrowserRoot\(rootId, BrowseExtras\.rootExtras\(BrowseStore\.rootChildrenStyle\(this\)\)\)/
    );
  });

  it('styles are persisted for a car that connects before JS', () => {
    const store = storeKt();
    expect(kotlinFn(store, 'persistRootChildrenStyle')).toMatch(
      /putString\(KEY_ROOT_CHILDREN_STYLE/
    );
    expect(store).toMatch(/node\.put\("childrenStyle"/);
    expect(store).toMatch(/node\.put\("extras"/);
    expect(kotlinFn(moduleKt(), 'setBrowseRootChildrenStyle')).toMatch(
      /BrowseStore\.persistRootChildrenStyle\(/
    );
  });
});

describe('Android Auto publishCount', () => {
  it('counts publishes of the same root and resets for a new one', () => {
    const fn = kotlinFn(storeKt(), 'persistRootId');
    expect(fn).toMatch(
      /if \(rootId == previous\) prefs\.getInt\(KEY_PUBLISH_COUNT, 0\) \+ 1 else 1/
    );
    expect(fn).toMatch(/editor\.remove\(KEY_PUBLISH_COUNT\)/);
    expect(moduleKt()).toMatch(
      /BrowseStore\.publishCount\(context\)\s*\?\.let \{ putInt\("publishCount", it\) \}/
    );
  });
});

describe('Android queue and metadata fixes', () => {
  it('a partial metadata update keeps the fields it leaves out', () => {
    const src = repoFile(ANDROID, 'tapedeck/model/TrackMetadata.kt');
    for (const key of ['title', 'artist', 'album', 'artwork', 'duration']) {
      expect(src).toContain(`bundle.containsKey("${key}")`);
    }
    expect(serviceKt()).toMatch(
      /currentTrack\.setMetadata\(this, bundle, player\.ratingType\)/
    );
  });

  it('a track without artwork has no artwork URI', () => {
    expect(repoFile(ANDROID, 'tapedeck/model/Track.kt')).toContain(
      'artwork = artwork?.toString()'
    );
    const item = repoFile(ANDROID, 'kotlinaudio/models/AudioItem.kt');
    expect(item).toContain('.setArtworkUri(artwork?.let(Uri::parse))');
    expect(item).toContain('.setAlbumTitle(albumTitle)');
  });

  it('load() replaces the active item in the queue mirror', () => {
    const src = repoFile(ANDROID, 'kotlinaudio/players/QueuedAudioPlayer.kt');
    const fn = src.match(
      /override fun load\(item: AudioItem\) \{[\s\S]*?\n {4}\}\n/
    );
    expect(fn).not.toBeNull();
    // Before the player changes, so its transition reads the new item.
    expect(fn![0]).toMatch(
      /queue\[index\] = mediaItem[\s\S]*exoPlayer\.addMediaItem\(index \+ 1, mediaItem\)/
    );
  });

  it('remove() drops repeated indexes', () => {
    expect(
      repoFile(ANDROID, 'kotlinaudio/players/QueuedAudioPlayer.kt')
    ).toContain('indexes.distinct().sortedDescending()');
  });
});

describe('Android cache directories', () => {
  it('clearCache() also deletes custom directories from earlier launches', () => {
    const src = repoFile(ANDROID, 'tapedeck/cache/AudioCacheManager.kt');
    const fn = kotlinFn(src, 'clear');
    expect(fn).toMatch(/configuredDirectories\(appContext\)/);
    expect(fn).toMatch(/SimpleCache\.delete\(/);
    expect(src).toMatch(
      /setConfiguredDirectories\(context, configuredDirectories\(context\) \+/
    );
  });
});
