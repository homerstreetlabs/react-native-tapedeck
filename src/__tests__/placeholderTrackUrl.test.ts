// Regression pin: a track with an empty `url` must stay addable.
//
// Apps commonly stage a queue of placeholder entries — `add()` the
// upcoming tracks with `url: ''`, then resolve the real source (signed
// CDN URL, offline lookup) and fill it in just before that track plays.
// PR #49 tightened `MediaURL.init?` to reject empty strings, which fixed
// an artwork crash but also made `Track.init?` fail for those
// placeholders, so `add()` rejected the whole batch with
// `invalid_track_object`. Callers that don't await/catch `add()` saw the
// selected track appear in the queue while the `play()` that followed it
// never ran — loaded, silent, and resuming from 0 on the next tap.
//
// Following the convention in upstreamIssueSweep.test.ts: the behaviour
// is native, so these assert on the Swift source rather than standing up
// an Xcode harness.

import * as fs from 'fs';
import * as path from 'path';

const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(__dirname, '..', '..', ...parts), 'utf8');

describe('empty track URLs (placeholder queue entries)', () => {
  const mediaURL = repoFile('ios/Models/MediaURL.swift');
  const track = repoFile('ios/Models/Track.swift');

  it('models an empty URL as a nil value rather than a failed init', () => {
    // `return nil` here would fail Track.init? and reject the add().
    expect(mediaURL).toMatch(/let value: URL\?/);
    expect(mediaURL).toMatch(/if trimmed\.isEmpty \{[\s\S]*?self\.value = nil/);
  });

  it('never stores the degenerate URL RCTConvert returns for ""', () => {
    // The empty branch has to bail before RCTConvert.nsurl is called —
    // that call is what produces the crashy bundle-path URL for "".
    const emptyBranch = mediaURL.indexOf('if trimmed.isEmpty');
    const nilAssignment = mediaURL.indexOf('self.value = nil');
    const convert = mediaURL.indexOf('RCTConvert.nsurl(rawUrl)');

    expect(emptyBranch).toBeGreaterThan(-1);
    expect(nilAssignment).toBeGreaterThan(emptyBranch);
    expect(convert).toBeGreaterThan(nilAssignment);
  });

  it('reports "" as the source URL for a placeholder track', () => {
    // URL(string: "") is nil, so AVPlayerWrapper.load takes its else
    // branch and fails the item with .invalidSourceUrl. That is a loud
    // failure rather than a no-op — reaching the player with an unfilled
    // placeholder is a caller bug, and it beats handing AVFoundation the
    // bogus asset the isLocal branch below would produce.
    expect(track).toMatch(/guard let value = url\.value else \{ return "" \}/);
  });

  it('marks a placeholder non-local so "" is parsed by URL(string:)', () => {
    // Load-bearing, and deliberately disagrees with isRemote(""): only
    // the remote branch rejects "". URL(fileURLWithPath: "") returns the
    // CWD rather than nil, so an isLocal = true placeholder would reach
    // AVFoundation as a real asset (6.0.9's behaviour) and would also be
    // picked up by the preload batching in TrackPlayer.prefetchNext.
    expect(mediaURL).toMatch(
      /if trimmed\.isEmpty \{[\s\S]*?self\.isLocal = false/
    );
  });

  it('still guards artwork downloads against a nil URL', () => {
    // The crash this originally fixed: a degenerate URL reaching
    // URLSession.dataTask(with:) blows up in URL._bridgeToObjectiveC().
    expect(track).toMatch(
      /guard let media = artworkURL, let artworkURL = media\.value else \{[\s\S]*?handler\(nil\)/
    );
    expect(repoFile('ios/Utils/Metadata.swift')).toMatch(
      /MediaURL\(object: metadata\["artwork"\]\)\?\.value/
    );
  });
});
