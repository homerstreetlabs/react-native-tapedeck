// Guards the direct-access path into the vendored SwiftAudioEx player.
//
// Before SwiftAudioEx was vendored (PR #51) it was a separate module, and
// `AudioPlayer.wrapper` -> `AVPlayerWrapper.avPlayer` were
// internal/fileprivate — unreachable at any access level. Three call
// sites therefore walked the object graph with Swift `Mirror` reflection:
// the preload swap-in, the cache-fronting controller, and the live-edge
// seek. Reflection matches on field *names*, so an upstream rename would
// have silently turned every one of them into a no-op.
//
// Vendoring made honest access possible. These pins keep it that way.
// Source-level assertions follow the convention used elsewhere in this
// suite (see `mediaMetadataChanged.test.ts:84`).

import * as fs from 'fs';
import * as path from 'path';

const repoRoot = path.join(__dirname, '..', '..');
const repoFile = (...parts: string[]) =>
  fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

const CALL_SITES = [
  ['LiveEdge', 'ios/Support/LiveEdge.swift'],
  ['PreloadSwapInController', 'ios/Support/PreloadSwapInController.swift'],
  [
    'CachePlaybackController',
    'ios/Support/AudioCache/CachePlaybackController.swift',
  ],
] as const;

describe('vendored player access', () => {
  it('exposes the AVPlayer and in-flight asset through AudioPlayer', () => {
    const audioPlayer = repoFile('ios/Vendor/SwiftAudioEx/AudioPlayer.swift');
    expect(audioPlayer).toMatch(/var underlyingAVPlayer: AVPlayer\? \{/);
    expect(audioPlayer).toMatch(/var underlyingAsset: AVAsset\? \{/);
  });

  it('keeps the wrapper fields reachable from sibling files', () => {
    // Upstream had these fileprivate; widened to internal so the
    // accessors above can read them. If they narrow again the accessors
    // stop compiling, but pin it so the intent is explicit.
    const wrapper = repoFile(
      'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapper.swift'
    );
    expect(wrapper).toMatch(/internal var avPlayer = AVPlayer\(\)/);
    expect(wrapper).toMatch(/internal var asset: AVAsset\? = nil/);
  });

  it('keeps avPlayer off the wrapper protocol', () => {
    // The protocol is the seam that lets the wrapper be faked; putting a
    // concrete AVPlayer on it would defeat that.
    const proto = repoFile(
      'ios/Vendor/SwiftAudioEx/AVPlayerWrapper/AVPlayerWrapperProtocol.swift'
    );
    expect(proto).not.toMatch(/avPlayer/);
  });

  it.each(CALL_SITES)(
    '%s resolves the player without reflection',
    (_name, file) => {
      const src = repoFile(file);
      expect(src).not.toMatch(/Mirror\(reflecting:/);
      expect(src).not.toMatch(/superclassMirror/);
      expect(src).toMatch(/underlying(AVPlayer|Asset)/);
    }
  );

  it('has no Mirror-based field lookup left anywhere in ios/', () => {
    // Belt-and-braces sweep: catches a new call site reintroducing the
    // pattern in a file the list above does not cover.
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.swift')) {
          if (/Mirror\(reflecting:/.test(fs.readFileSync(full, 'utf8'))) {
            offenders.push(path.relative(repoRoot, full));
          }
        }
      }
    };
    walk(path.join(repoRoot, 'ios'));
    expect(offenders).toEqual([]);
  });
});
