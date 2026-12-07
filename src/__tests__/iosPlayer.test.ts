// Source-level pins for iOS player fixes, following the convention in
// `upstreamIssueSweep.test.ts`. They fail loudly if a refactor drops one
// of these guards.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

const extract = (source: string, pattern: RegExp) => {
  const match = source.match(pattern);
  expect(match).not.toBeNull();
  return match![0];
};

describe('iOS sync getters read after pending calls', () => {
  const mm = repoFile('ios', 'TrackPlayer.mm');

  it('gives TrackPlayer its own serial method queue', () => {
    expect(mm).toMatch(
      /_methodQueue = dispatch_queue_create\([^;]*DISPATCH_QUEUE_SERIAL\)/
    );
    expect(mm).toMatch(
      /- \(dispatch_queue_t\)methodQueue\s*\{\s*return _methodQueue;/
    );
  });

  it.each([
    'getActiveTrackIndex',
    'getPlayWhenReady',
    'getProgress',
    'getQueue',
    'isPlaying',
  ])('%s waits for calls already on the method queue', (getter) => {
    const fn = extract(
      mm,
      new RegExp(`- \\((?:id|\\w+ \\*)\\)${getter} \\{[\\s\\S]*?\\n\\}`)
    );
    expect(fn).toMatch(/readAfterPendingCalls:/);
  });

  it('rethrows a getter exception outside dispatch_sync', () => {
    const fn = extract(mm, /- \(id\)readAfterPendingCalls:[\s\S]*?\n\}/);
    expect(fn).toMatch(
      /dispatch_sync\(_methodQueue, \^\{[\s\S]*@catch[\s\S]*\}\);\s*if \(exception\) \{\s*@throw exception;/
    );
  });

  it.each([
    'getActiveTrackIndex',
    'getPlayWhenReady',
    'getProgress',
    'getQueue',
  ])('drops the unbridged async %s', (getter) => {
    const swift = repoFile('ios', 'TrackPlayer.swift');
    expect(swift).not.toMatch(new RegExp(`public func ${getter}\\(resolve:`));
    expect(mm).not.toMatch(new RegExp(`${getter}WithResolve:`));
  });
});

describe('iOS wrapper state callbacks', () => {
  const wrapper = repoFile(
    'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
  );

  it('run on a serial queue after the state barrier', () => {
    expect(wrapper).toMatch(
      /stateCallbackQueue = DispatchQueue\(\s*label: "[^"]*"\s*\)/
    );
    const setter = extract(
      wrapper,
      /var state: AVPlayerWrapperState \{[\s\S]*?\n {4}\}/
    );
    const barrier = extract(
      setter,
      /stateQueue\.async\(flags: \.barrier\)[\s\S]*?\n {12}\}/
    );
    expect(barrier).toMatch(/stateCallbackQueue\.async/);
    expect(barrier).not.toMatch(/self\.delegate\?\.AVWrapper\(didChangeState:/);
  });

  it('are delivered before stop and unload return', () => {
    const wait = extract(
      wrapper,
      /private func waitForStateCallbacks\(\) \{[\s\S]*?\n {4}\}/
    );
    expect(wait).toMatch(
      /stateQueue\.sync \{\s*\}[\s\S]*stateCallbackQueue\.sync \{\s*\}/
    );
    const stop = extract(wrapper, /\n {4}func stop\(\) \{[\s\S]*?\n {4}\}/);
    expect(stop).toMatch(/state = \.stopped[\s\S]*waitForStateCallbacks\(\)/);
    const unload = extract(wrapper, /\n {4}func unload\(\) \{[\s\S]*?\n {4}\}/);
    expect(unload).toMatch(/state = \.idle[\s\S]*waitForStateCallbacks\(\)/);
  });

  it('record playing from the observers only while an item is loaded', () => {
    const status = extract(
      wrapper,
      /func player\(didChangeTimeControlStatus status: AVPlayer\.TimeControlStatus\) \{[\s\S]*?\n {4}\}/
    );
    expect(status).toMatch(
      /case \.playing:\s*if self\.asset != nil \{\s*self\.state = \.playing/
    );
    const start = extract(wrapper, /func audioDidStart\(\) \{[\s\S]*?\n {4}\}/);
    expect(start).toMatch(/if asset != nil \{\s*state = \.playing/);
  });
});

describe('iOS setQueue', () => {
  it('resolves nothing, matching Promise<void>', () => {
    const swift = repoFile('ios', 'TrackPlayer.swift');
    const fn = extract(
      swift,
      /public func setQueue\(\s*trackDicts:[\s\S]*?\n {4}\}/
    );
    expect(fn).toMatch(/player\.add\(items: tracks\)\s*resolve\(NSNull\(\)\)/);
  });
});

describe('iOS play() on an empty queue', () => {
  it('resolves without starting playback', () => {
    const swift = repoFile('ios', 'TrackPlayer.swift');
    const play = extract(swift, /public func play\(resolve:[\s\S]*?\n {4}\}/);
    expect(play).toMatch(
      /let started = startPlayback\(\)\s*resolve\(NSNull\(\)\)\s*return started/
    );
    const start = extract(
      swift,
      /private func startPlayback\(\) -> Bool \{[\s\S]*?\n {4}\}/
    );
    const guardAt = start.search(
      /guard let track = player\.currentItem as\? Track else \{\s*return false/
    );
    expect(guardAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(start.indexOf('player.play()'));
  });

  it('shows CarPlay Now Playing only when playback was requested', () => {
    const mm = repoFile('ios', 'TrackPlayer.mm');
    const fn = extract(mm, /- \(void\)play:[\s\S]*?\n\}/);
    expect(fn).toMatch(
      /if \(\[nativeTrackPlayer playWithResolve:resolve reject:reject\]\) \{[\s\S]*notifyPlaybackStarted/
    );
  });

  it('forgets the source URL when the wrapper unloads', () => {
    const wrapper = repoFile(
      'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
    );
    const fn = extract(wrapper, /func unload\(\) \{[\s\S]*?\n {4}\}/);
    expect(fn).toMatch(/url = nil/);
  });
});

describe('iOS one-item repeat queue skip', () => {
  it('replays only when playback was requested', () => {
    const swift = repoFile('ios/Vendor/SwiftAudioEx/QueuedAudioPlayer.swift');
    const fn = extract(
      swift,
      /func onSkippedToSameCurrentItem\(\) \{[\s\S]*?\n {4}\}/
    );
    expect(fn).toMatch(
      /if \(wrapper\.playWhenReady\) \{\s*replay\(\)\s*\} else \{\s*seek\(to: 0\)/
    );
  });
});

describe('iOS insert before the current item', () => {
  it('shifts the current index for a one-item queue', () => {
    const swift = repoFile('ios/Vendor/SwiftAudioEx/QueueManager.swift');
    const fn = extract(
      swift,
      /public func add\(_ items: \[T\], at index: Int\) throws \{[\s\S]*?\n {4}\}/
    );
    expect(fn).toMatch(
      /if \(currentIndex >= index\) \{\s*currentIndex \+= items\.count/
    );
  });
});
