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

describe('caching resource loader', () => {
  const loader = repoFile(
    'ios/Support/AudioCache/CachingResourceLoaderDelegate.swift'
  );
  const cache = repoFile('ios/Support/AudioCache/AudioCache.swift');
  const cpc = repoFile('ios/Support/AudioCache/CachePlaybackController.swift');

  it('rejects non-2xx, manifest and length-less responses before use', () => {
    expect(cache).toMatch(/static func validate\(response: URLResponse\)/);
    expect(cache).toMatch(/!\(200\.\.\.299\)\.contains\(http\.statusCode\)/);
    expect(cache).toMatch(/"application\/vnd\.apple\.mpegurl"/);
    expect(cache).toMatch(/"application\/dash\+xml"/);
    // A redirect can end at a playlist served with a generic MIME type.
    expect(cache).toMatch(
      /if let finalURL = response\.url, isStreamingManifestURL\(finalURL\)/
    );
    expect(cache).toMatch(/response\.expectedContentLength <= 0/);
    expect(loader).toMatch(
      /if let error = AudioCache\.validate\(response: response\) \{\s*completionHandler\(\.cancel\)/
    );
  });

  it('commits only a download that matched its Content-Length', () => {
    expect(loader).toMatch(
      /guard error == nil, contentLength > 0, bytesStaged == contentLength else \{\s*download = \.stopped\s*return/
    );
  });

  it('finishes each request once its own range is delivered', () => {
    expect(loader).toMatch(/private func processPendingRequests\(\)/);
    expect(loader).toMatch(/requestsAllDataToEndOfResource/);
    // Never respond past the requested range.
    expect(loader).toMatch(
      /let limit = min\(end \?\? bytesStaged, bytesStaged\)/
    );
    // Bytes are served from the staging file, not an ever-growing buffer.
    expect(loader).not.toMatch(/receivedData/);
  });

  it('propagates errors and resets the task so a later request restarts', () => {
    const fail = loader.match(
      /private func failAll\(with error: Error\)[\s\S]*?\n {4}\}/m
    );
    expect(fail).not.toBeNull();
    expect(fail![0]).toMatch(/finishLoading\(with: error\)/);
    expect(fail![0]).toMatch(/stopUpstream\(\)/);
    const stop = loader.match(/private func stopUpstream\(\)[\s\S]*?\n {4}\}/m);
    expect(stop).not.toBeNull();
    expect(stop![0]).toMatch(/dataTask = nil/);
    expect(stop![0]).toMatch(/invalidateAndCancel\(\)/);
    expect(loader).toMatch(/finishTasksAndInvalidate\(\)/);
  });

  it('ties the delegate to its asset and cancels it on teardown', () => {
    expect(loader).toMatch(/func attach\(to asset: AVURLAsset/);
    expect(loader).toMatch(/objc_setAssociatedObject/);
    const preloader = repoFile('ios/Support/Preloader.swift');
    const tearDown = preloader.match(
      /private func tearDown\(slot: Slot\)[\s\S]*?\n {4}\}/m
    );
    expect(tearDown).not.toBeNull();
    expect(tearDown![0]).toMatch(/slot\.loaderDelegate\?\.cancel\(\)/);
    expect(cpc).toMatch(/delegate\.attach\(to: asset/);
    expect(cpc).not.toMatch(/delegates\[key\] = delegate/);
  });

  it('declares a UTI, not a MIME type, as the content type', () => {
    expect(loader).not.toMatch(/"audio\/mpeg"/);
    expect(loader).toMatch(/UTType\(mimeType: mime\)/);
    expect(loader).toMatch(/import UniformTypeIdentifiers/);
  });

  it('falls back to an uncached item for unsupported upstreams', () => {
    expect(cpc).toMatch(/delegate\.onUnsupportedResponse = \{/);
    expect(cpc).toMatch(/private func playUncached\(/);
  });
});

describe('cache failures and clearing', () => {
  it('reports a swapped-in item whose asset fails to load', () => {
    // Without it, an HTTP error behind the cache left the player
    // buffering with no error.
    const wrapper = repoFile(
      'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
    );
    const fn = wrapper.match(
      /func replaceCurrentItem\(with item: AVPlayerItem, for url: URL, at position: TimeInterval\? = nil\) -> Bool \{[\s\S]*?\n {4}\}\n/
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(
      /loadValuesAsynchronously\(forKeys: \["playable"\]\)/
    );
    expect(fn![0]).toMatch(/self\.asset === swappedAsset/);
    expect(fn![0]).toMatch(/self\.playbackFailed\(/);
  });

  it('clears the default directory before the cache is configured', () => {
    const cache = repoFile('ios/Support/AudioCache/AudioCache.swift');
    const fn = cache.match(/public func clear\(\) \{[\s\S]*?\n {4}\}\n/);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(
      /let dir = self\.directory \?\? AudioCache\.defaultDirectory\(\)/
    );
    expect(fn![0]).not.toMatch(/guard let dir = self\.directory/);
  });
});

describe('cache keys', () => {
  it('the preloader keys the cache like playback does', () => {
    const preloader = repoFile('ios/Support/Preloader.swift');
    expect(preloader).toMatch(
      /let key = track\.cacheKey \?\? url\.absoluteString/
    );
    const tp = repoFile('ios', 'TrackPlayer.swift');
    expect(tp).toMatch(
      /entries\.append\(\(index: i, url: url, track: track\)\)/
    );
    const cpc = repoFile(
      'ios/Support/AudioCache/CachePlaybackController.swift'
    );
    expect(cpc).toMatch(
      /\(item as\? Track\)\?\.cacheKey \?\? url\.absoluteString/
    );
  });

  it('prefetch downloads the real URL and stores it under the key', () => {
    const ts = repoFile('src', 'trackPlayer.ts');
    expect(ts).toMatch(/TrackPlayer\.prefetch\(url, resolveCacheKey\(url\)\)/);
    const mm = repoFile('ios', 'TrackPlayer.mm');
    expect(mm).toMatch(/prefetchWithUrl:url cacheKey:cacheKey completion:/);
    const cache = repoFile('ios/Support/AudioCache/AudioCache.swift');
    expect(cache).toMatch(
      /public func prefetch\(url urlString: String, cacheKey: String\?/
    );
  });
});

describe('prefetch and preload of live streams', () => {
  const cache = repoFile('ios/Support/AudioCache/AudioCache.swift');

  it('checks the prefetch response before downloading the body', () => {
    // A download task only reports once the body is complete, which for
    // an Icecast stream is never.
    expect(cache).not.toMatch(/URLSession\.shared\.downloadTask/);
    const download = cache.match(
      /private final class PrefetchDownload[\s\S]*?\n\}/m
    );
    expect(download).not.toBeNull();
    expect(download![0]).toMatch(
      /if let error = AudioCache\.validate\(response: response\) \{[\s\S]*?completionHandler\(\.cancel\)/
    );
    expect(download![0]).toMatch(
      /expectedLength > 0 && bytesWritten == expectedLength/
    );
    expect(download![0]).toMatch(/finishTasksAndInvalidate\(\)/);
  });

  it('preloadNext skips live and manifest items and reports them', () => {
    const tp = repoFile('ios', 'TrackPlayer.swift');
    const fn = tp.match(/public func preloadNext\([\s\S]*?\n {4}\}/m);
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(
      /if track\.isLiveStream == true \{\s*preloader\.reportNotPreloaded\(trackIndex: i, error: "[^"]+"\)\s*continue/
    );
    expect(fn![0]).toMatch(
      /AudioCache\.isStreamingManifest\(url: url, trackType: track\.type\) \{\s*preloader\.reportNotPreloaded\(trackIndex: i, error: "[^"]+"\)\s*continue/
    );
    // Same payload as Android for a track it has nothing to preload for.
    const preloader = repoFile('ios/Support/Preloader.swift');
    const report = preloader.match(
      /func reportNotPreloaded\(trackIndex: Int, error: String\) \{[\s\S]*?\n {4}\}/
    );
    expect(report).not.toBeNull();
    expect(report![0]).toMatch(/"preload-failed"/);
    expect(report![0]).toMatch(/"reason": "unknown"/);
    expect(report![0]).toMatch(/"error": error/);
  });
});

describe('active track change reason', () => {
  const queued = repoFile('ios/Vendor/SwiftAudioEx/QueuedAudioPlayer.swift');
  const event = repoFile('ios/Vendor/SwiftAudioEx/Event.swift');
  const tp = repoFile('ios', 'TrackPlayer.swift');

  it('maps native reasons onto the JS strings', () => {
    expect(event).toMatch(/public enum CurrentItemChangeReason: String/);
    expect(event).toMatch(/case repeatTrack = "repeat"/);
    expect(event).toMatch(/case playlistChanged/);
    expect(event).toMatch(/reason: CurrentItemChangeReason\n {4}\)/);
  });

  it('sets the reason before the queue mutation and resets it', () => {
    const helper = queued.match(
      /private func withChangeReason<T>[\s\S]*?\n {4}\}/m
    );
    expect(helper).not.toBeNull();
    expect(helper![0]).toMatch(
      /defer \{ pendingChangeReason = \.playlistChanged \}/
    );
    // Skips and jumps are `seek`; an item playing to its end is `auto`.
    expect(queued).toMatch(
      /withChangeReason\(\.seek\) \{ queue\.next\(wrap: repeatMode == \.queue\) \}/
    );
    expect(queued).toMatch(
      /withChangeReason\(\.seek\) \{ queue\.previous\(wrap: repeatMode == \.queue\) \}/
    );
    expect(queued).toMatch(
      /withChangeReason\(\.seek\) \{ try queue\.jump\(to: index\) \}/
    );
    expect(queued).toMatch(
      /withChangeReason\(\.auto\) \{ queue\.next\(wrap: true\) \}/
    );
    expect(queued).toMatch(
      /withChangeReason\(\.auto\) \{ queue\.next\(wrap: false\) \}/
    );
    // Consumed on emit so it can't leak into a later event.
    const changed = queued.match(
      /func onCurrentItemChanged\(\)[\s\S]*?\n {4}\}/m
    );
    expect(changed).not.toBeNull();
    expect(changed![0]).toMatch(
      /let reason = pendingChangeReason\s*pendingChangeReason = \.playlistChanged/
    );
  });

  it('reports a repeat-one loop after the replay', () => {
    const end = queued.match(
      /override func AVWrapperItemDidPlayToEndTime\(\)[\s\S]*?\n {4}\}/m
    );
    expect(end).not.toBeNull();
    expect(end![0]).toMatch(
      /self\.replay\(\)[\s\S]*self\.emitRepeat\(lastPosition: endPosition\)/
    );
    expect(queued).toMatch(/lastItem: currentItem,\s*lastIndex: index,/);
    expect(queued).toMatch(/reason: \.repeatTrack/);
  });

  it('forwards the reason to JS, including from reset()', () => {
    expect(tp).toMatch(/a\["reason"\] = reason\.rawValue/);
    const reset = tp.match(/public func reset\([\s\S]*?\n {4}\}/m);
    expect(reset).not.toBeNull();
    expect(reset![0]).toMatch(
      /"reason": CurrentItemChangeReason\.playlistChanged\.rawValue/
    );
  });

  it('item swap-in controllers ignore repeat loops', () => {
    for (const file of [
      'ios/Support/PreloadSwapInController.swift',
      'ios/Support/AudioCache/CachePlaybackController.swift',
    ]) {
      expect(repoFile(file)).toMatch(
        /if data\.reason == \.repeatTrack \{ return \}/
      );
    }
  });
});

describe('play after the queue ended', () => {
  const wrapper = repoFile(
    'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
  );
  const audioPlayer = repoFile('ios/Vendor/SwiftAudioEx/AudioPlayer.swift');

  it('play() restarts an ended item from the start', () => {
    const play = wrapper.match(/\n {4}func play\(\) \{[\s\S]*?\n {4}\}/m);
    expect(play).not.toBeNull();
    const restart = play![0].indexOf('if (state == .ended)');
    expect(restart).toBeGreaterThan(-1);
    expect(play![0].indexOf('seek(to: 0)')).toBeGreaterThan(restart);
    expect(play![0].indexOf('playWhenReady = true')).toBeGreaterThan(restart);
  });

  it('setting playWhenReady to true goes through play()', () => {
    const prop = audioPlayer.match(
      /public var playWhenReady: Bool \{[\s\S]*?\n {4}\}/m
    );
    expect(prop).not.toBeNull();
    expect(prop![0]).toMatch(/if \(newValue\) \{\s*wrapper\.play\(\)/);
  });

  it('a seek leaves the ended state', () => {
    for (const name of ['seek\\(to seconds', 'seek\\(by seconds']) {
      const fn = wrapper.match(
        new RegExp(`func ${name}: TimeInterval\\)[\\s\\S]*?\\n {4}\\}`, 'm')
      );
      expect(fn).not.toBeNull();
      expect(fn![0]).toMatch(/leaveEndedState\(\)/);
    }
    const leave = wrapper.match(
      /private func leaveEndedState\(\) \{[\s\S]*?\n {4}\}/m
    );
    expect(leave).not.toBeNull();
    expect(leave![0]).toMatch(/guard state == \.ended else \{ return \}/);
    expect(leave![0]).toMatch(/applyAVPlayerRate\(\)/);
    expect(leave![0]).toMatch(/state = \.paused/);
  });
});

describe('skip to the current index after the queue ended', () => {
  const queued = repoFile('ios/Vendor/SwiftAudioEx/QueuedAudioPlayer.swift');

  // The same index rewinds with seek(to: 0), which leaves the ended state.
  // queue.jump would reach onSkippedToSameCurrentItem, whose playbackActive
  // guard ignores an ended player.
  it('jumpToItem rewinds the current index with a seek', () => {
    const jump = queued.match(
      /public func jumpToItem\(atIndex[\s\S]*?\n {4}\}/m
    );
    expect(jump).not.toBeNull();
    expect(jump![0]).toMatch(
      /if \(index == currentIndex\) \{\s*seek\(to: 0\)\s*\} else \{\s*_ = try withChangeReason\(\.seek\) \{ try queue\.jump\(to: index\) \}/
    );
  });
});

describe('the ended state holds until something leaves it', () => {
  const wrapper = repoFile(
    'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
  );

  // AVPlayerItem can report playbackLikelyToKeepUp after it plays to its
  // end. Moving an ended player to ready kept playWhenReady set with no
  // progress, and play() no longer saw .ended, so it never restarted.
  it('a late playbackLikelyToKeepUp does not move ended to ready', () => {
    const fn = wrapper.match(
      /func item\(didUpdatePlaybackLikelyToKeepUp[\s\S]*?\n {4}\}/m
    );
    expect(fn).not.toBeNull();
    expect(fn![0]).toMatch(/state != \.ended/);
  });

  it('a paused timeControlStatus does not move ended to paused', () => {
    const fn = wrapper.match(
      /func player\(didChangeTimeControlStatus[\s\S]*?\n {4}\}/m
    );
    expect(fn).not.toBeNull();
    const paused = fn![0].slice(
      fn![0].indexOf('case .paused:'),
      fn![0].indexOf('case .waitingToPlayAtSpecifiedRate:')
    );
    expect(paused).toMatch(/state != \.ended/);
  });
});

describe('running out of audio', () => {
  const wrapper = repoFile(
    'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
  );

  // With `minBuffer` set, AVPlayer stops at a stall and never resumes. The
  // stop used to count as an outside pause. `ios-stall-*` runs it for real.
  it('waits out a stall and does not take it for an outside pause', () => {
    expect(wrapper).toMatch(
      /func itemPlaybackStalled\(\) \{\s*waitOutStall\(\)/
    );
    expect(wrapper).toMatch(
      /if isStartingStallWait \|\| \(isWaitingOutStall && avPlayer\.rate != 0\) \{ return \}/
    );
  });

  it('goes back to starting without the wait once it plays', () => {
    expect(wrapper).toMatch(/self\.state = \.playing\s*\}\s*endStallWait\(\)/);
  });
});

describe('playback failures', () => {
  const wrapper = repoFile(
    'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
  );
  const audioPlayer = repoFile('ios/Vendor/SwiftAudioEx/AudioPlayer.swift');
  const itemObserver = repoFile(
    'ios/Vendor/SwiftAudioEx/Observer/AVPlayerItemObserver.swift'
  );

  it('reports a failure that arrives by several routes once', () => {
    const report = wrapper.match(
      /private func reportObservedFailure\(_ error: Error\?\) \{[\s\S]*?\n {4}\}/
    );
    expect(report).not.toBeNull();
    expect(report![0]).toMatch(/guard state != \.failed else \{ return \}/);
    expect(wrapper).toMatch(
      /func itemFailedToPlayToEndTime\(error: Error\?\) \{\s*reportObservedFailure\(error\)\s*\}/
    );
    // The second route that made each failure reach JS twice.
    expect(wrapper).not.toMatch(/AVWrapperItemFailedToPlayToEndTime/);
    expect(audioPlayer).not.toMatch(/AVWrapperItemFailedToPlayToEndTime/);
  });

  it('reads the player error without force-unwrapping the item', () => {
    const status = wrapper.match(
      /func player\(statusDidChange status: AVPlayer\.Status\) \{[\s\S]*?\n {4}\}/
    );
    expect(status).not.toBeNull();
    expect(status![0]).toMatch(/reportObservedFailure\(avPlayer\.error\)/);
    expect(wrapper).not.toMatch(/item!\./);
  });

  it('observes the item status', () => {
    expect(itemObserver).toMatch(
      /static let status = #keyPath\(AVPlayerItem\.status\)/
    );
    expect(itemObserver).toMatch(
      /forKeyPath: AVPlayerItemKeyPath\.status, options: \[\.initial, \.new\]/
    );
    expect(itemObserver).toMatch(
      /removeObserver\(self, forKeyPath: AVPlayerItemKeyPath\.status/
    );
    expect(itemObserver).toMatch(
      /item\.status == \.failed \{\s*delegate\?\.item\(didFailWithError: item\.error\)/
    );
    expect(wrapper).toMatch(
      /func item\(didFailWithError error: Error\?\) \{\s*reportObservedFailure\(error\)\s*\}/
    );
  });
});

describe('cache stats and origin requests', () => {
  const loader = repoFile(
    'ios/Support/AudioCache/CachingResourceLoaderDelegate.swift'
  );

  it('counts one hit or miss per playback or preload', () => {
    expect(loader).toMatch(/private var lookupRecorded = false/);
    expect(loader).toMatch(
      /if !lookupRecorded \{\s*lookupRecorded = true\s*cache\.recordHit\(forKey: cacheKey\)/
    );
    expect(loader).toMatch(
      /if !lookupRecorded \{\s*lookupRecorded = true\s*cache\?\.recordMiss\(\)/
    );
  });

  it('sends the track user agent to the server', () => {
    expect(loader).toMatch(
      /if let userAgent = userAgent \{\s*request\.setValue\(userAgent, forHTTPHeaderField: "User-Agent"\)/
    );
    const cpc = repoFile(
      'ios/Support/AudioCache/CachePlaybackController.swift'
    );
    expect(cpc).toMatch(/userAgent: \(item as\? Track\)\?\.userAgent/);
  });

  it('preloads with the track headers and user agent', () => {
    const preloader = repoFile('ios/Support/Preloader.swift');
    expect(preloader).toMatch(/let options = track\.getAssetOptions\(\)/);
    expect(preloader).toMatch(
      /AVURLAsset\(url: cachingURL, options: options\)/
    );
    expect(preloader).toMatch(/AVURLAsset\(url: url, options: options\)/);
    expect(preloader).toMatch(
      /httpHeaders: track\.headers\?\.compactMapValues \{ \$0 as\? String \} \?\? \[:\],\s*userAgent: track\.userAgent/
    );
    // A manifest URL is reported as not preloaded, not as completed.
    expect(preloader).toMatch(
      /if AudioCache\.isStreamingManifestURL\(url\) \{\s*reportNotPreloaded\(/
    );
  });
});

describe('CarPlay publish count', () => {
  const bridge = repoFile('ios/Components/CarPlay/RNTapedeckCarPlayBridge.m');

  it('counts publishes of one root id across launches', () => {
    const persist = bridge.match(
      /- \(void\)persistRootId:\(nullable NSString \*\)rootId \{[\s\S]*?\n\}/
    );
    expect(persist).not.toBeNull();
    expect(persist![0]).toMatch(
      /\[rootId isEqualToString:\[defaults stringForKey:kRNAPCarPlayDefaultsRootIdKey\]\]/
    );
    expect(persist![0]).toMatch(
      /\[defaults setInteger:count forKey:kRNAPCarPlayDefaultsPublishCountKey\]/
    );
    expect(persist![0]).toMatch(
      /\[defaults removeObjectForKey:kRNAPCarPlayDefaultsPublishCountKey\]/
    );
  });

  it('reports the count with the root id', () => {
    const info = bridge.match(
      /- \(NSDictionary<NSString \*, id> \*\)browseTreeInfo \{[\s\S]*?\n\}/
    );
    expect(info).not.toBeNull();
    expect(info![0]).toMatch(/@"publishCount": @\(count\)/);
  });
});
