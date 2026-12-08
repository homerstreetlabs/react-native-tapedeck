// Regression pins for a batch of upstream-reported issues.
//
// The behaviour being fixed is almost entirely native (Swift / Kotlin)
// or lives inside React hooks. Following the convention already used by
// `mediaMetadataChanged.test.ts` and `iosNextPreviousCommandsSkip.test.ts`,
// these assert on the source rather than standing up a
// react-test-renderer / Xcode / Gradle harness for a handful of lines.
// They are cheap and they fail loudly if a later refactor drops a guard.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

describe('foreground resync (stale hooks after backgrounded pause)', () => {
  // While the app is backgrounded on Android, playback events are
  // delivered to the headless JS runtime, so foreground hooks that only
  // update from events go stale — pausing from the notification shade
  // left `useIsPlaying()` reporting true.
  const helper = repoFile('src/hooks/useResyncOnForeground.ts');

  it('only resyncs when the app becomes active', () => {
    expect(helper).toMatch(/next === 'active'/);
    expect(helper).toMatch(/AppState\.addEventListener\('change'/);
  });

  it('removes its AppState subscription on unmount', () => {
    expect(helper).toMatch(/subscription\.remove\(\)/);
  });

  it('holds the callback in a ref so callers need not memoize', () => {
    // Otherwise every render would tear down and re-add the listener.
    expect(helper).toMatch(/useRef/);
    expect(helper).toMatch(/\[\]\)/);
  });

  it.each([
    ['usePlayWhenReady', 'src/hooks/usePlayWhenReady.ts'],
    ['usePlaybackState', 'src/hooks/usePlaybackState.ts'],
    ['useActiveTrack', 'src/hooks/useActiveTrack.ts'],
  ])('%s resyncs on foreground', (_name, file) => {
    expect(repoFile(file)).toMatch(/useResyncOnForeground\(/);
  });
});

describe('native branches (source-level pins)', () => {
  it('iOS skip carries playWhenReady, not the transient player state', () => {
    // `playerState == .playing` is false while loading/buffering, so
    // using it force-paused any skip issued during spin-up.
    const swift = repoFile('ios', 'TrackPlayer.swift');
    const fn = swift.match(
      /public func skip\(\s*to trackIndex[\s\S]*?\n {4}\}/m
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/playWhenReady:\s*player\.playWhenReady/);
    expect(fn![0]).not.toMatch(/playerState == \.playing/);
  });

  it('iOS publishes an app-declared duration on load', () => {
    const swift = repoFile('ios/Vendor/SwiftAudioEx/AudioPlayer.swift');
    const fn = swift.match(
      /public func loadNowPlayingMetaValues\(\)[\s\S]*?\n {4}\}/m
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/DurationProviding/);
    // …and the periodic republish must not clobber it back to 0.
    expect(swift).toMatch(/private func resolvedDuration\(\)/);
    expect(swift).toMatch(
      /MediaItemProperty\.duration\(resolvedDuration\(\)\)/
    );
  });

  it('iOS Track conforms to DurationProviding', () => {
    const track = repoFile('ios/Models/Track.swift');
    expect(track).toMatch(/DurationProviding/);
    expect(track).toMatch(/func getDuration\(\) -> Double\?/);
  });

  it('iOS applies remote commands even with no item loaded', () => {
    // updateOptions typically runs before any track is added; bailing
    // on a nil currentItem silently dropped the capabilities, which is
    // what made lock-screen seek/skip buttons look intermittent.
    const swift = repoFile('ios/Vendor/SwiftAudioEx/AudioPlayer.swift');
    const fn = swift.match(
      /public var remoteCommands: \[RemoteCommand\][\s\S]*?\n {4}\}/m
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(
      /else \{[\s\S]*enableRemoteCommands\(remoteCommands\)/
    );
  });

  it('iOS keeps adaptive-streaming manifests out of the cache and preloader', () => {
    const cache = repoFile('ios/Support/AudioCache/AudioCache.swift');
    // The declared track type beats URL sniffing — HLS from an
    // extensionless or redirecting endpoint has no `.m3u8` to detect.
    expect(cache).toMatch(/static func isStreamingManifest\(url:.*trackType:/);
    expect(cache).toMatch(/hasSuffix\("\.m3u"\)/);

    // The preload path was the actual gap: it relied entirely on
    // makeCachingURL returning nil.
    const tp = repoFile('ios', 'TrackPlayer.swift');
    expect(tp).toMatch(
      /AudioCache\.isStreamingManifest\(url: url, trackType: track\.type\)/
    );

    const preloader = repoFile('ios/Support/Preloader.swift');
    expect(preloader).toMatch(/AudioCache\.isStreamingManifestURL\(url\)/);

    const cpc = repoFile(
      'ios/Support/AudioCache/CachePlaybackController.swift'
    );
    expect(cpc).toMatch(/isStreamingManifest\(url: url, trackType:/);
  });

  it('Android media-session play snaps a live stream to the live edge', () => {
    // Android Auto / notification / Bluetooth are served by the
    // forwarding player, which delegates to JS and never reaches
    // MusicService.play() where the live-edge branch lives.
    const kt = repoFile(
      'android/src/main/java/com/homerstreetlabs/kotlinaudio/players/BaseAudioPlayer.kt'
    );
    const fwd = kt.match(
      /inner class InnerForwardingPlayer[\s\S]*?override fun play\(\)[\s\S]*?\n {8}\}/m
    );
    expect(fwd).not.toBeNull();
    expect(fwd![0]).toMatch(/resumeLiveAtEdge/);
    expect(fwd![0]).toMatch(/seekToLiveEdge\(\)/);

    // A live-window seek needs a re-prepare, or it lands on the stale
    // pre-pause buffer instead of genuinely live media.
    const seek = kt.match(/open fun seekToLiveEdge\(\)[\s\S]*?\n {4}\}/m);
    expect(seek).not.toBeNull();
    expect(seek![0]).toMatch(/seekToDefaultPosition\(\)/);
    expect(seek![0]).toMatch(/prepare\(\)/);
  });

  it('Android propagates liveResumeBehavior to the forwarding player', () => {
    const svc = repoFile(
      'android/src/main/java/com/homerstreetlabs/tapedeck/service/MusicService.kt'
    );
    expect(svc).toMatch(/player\.resumeLiveAtEdge = resumeLiveAtEdge/);
  });
});
