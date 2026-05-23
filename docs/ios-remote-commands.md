# iOS remote commands & AirPods gestures

iOS hard-wires several inputs onto `MPRemoteCommandCenter`:

| Input | Command |
|---|---|
| AirPods double-press | `nextTrackCommand` |
| AirPods triple-press | `previousTrackCommand` |
| Lock-screen / Control Center / CarPlay tap | whichever command the displayed button maps to |
| Bluetooth car head unit | next/previous track buttons → `nextTrackCommand` / `previousTrackCommand` |

The library binds those commands to the JS `RemoteNext` / `RemotePrevious` events by default, which is the right behaviour for music / queue-driven apps. Podcast, audiobook, and single-stream apps usually want the AirPods gesture to **seek within the current episode** rather than change tracks.

## `iosNextPreviousCommandsSkip`

Set this `UpdateOptions` flag to `true` to re-route the next/previous remote commands to seek by `forwardJumpInterval` / `backwardJumpInterval`:

```ts
import TrackPlayer, { Capability } from 'react-native-audio-player';

await TrackPlayer.updateOptions({
  capabilities: [
    Capability.Play,
    Capability.Pause,
    Capability.JumpForward,
    Capability.JumpBackward,
  ],
  forwardJumpInterval: 30,
  backwardJumpInterval: 15,
  iosNextPreviousCommandsSkip: true,
});
```

When enabled:

- AirPods double-press → seek forward `forwardJumpInterval` seconds, emit `RemoteJumpForward`.
- AirPods triple-press → seek back `backwardJumpInterval` seconds, emit `RemoteJumpBackward`.
- The queue cursor does **not** move.

Default is `false`. The flag is iOS-only; Android remote commands are unaffected.

## Lock-screen UI: the iOS limitation

iOS does not let the library re-skin the next/previous arrows on the lock screen — those buttons are part of the system UI and the OS picks the glyph based on which commands you've enabled. If you want the actual **15s/30s skip arrows** on the lock screen instead of next/previous arrows, you have to:

1. Set `iosNextPreviousCommandsSkip: true` (so the gesture actually seeks).
2. **Also** include `Capability.JumpForward` / `Capability.JumpBackward` in `capabilities` and **remove** `Capability.SkipToNext` / `Capability.SkipToPrevious`.

This combo tells iOS "this app handles skip-by-interval commands, not next/previous track" — and you get the correct glyph plus correct behaviour.

| Goal | `capabilities` | `iosNextPreviousCommandsSkip` |
|---|---|---|
| Music app (track navigation) | `SkipToNext`, `SkipToPrevious` | `false` (default) |
| Podcast app, lock screen shows skip arrows | `JumpForward`, `JumpBackward` | `true` |
| Podcast app, lock screen shows next/prev (but AirPods still seek) | `SkipToNext`, `SkipToPrevious` | `true` |

## Lock-screen controls dead on first play

If your users report lock-screen / Control Center / AirPods controls doing nothing on the *first* play after a fresh launch (and working fine on the second tap), the library handles this. Two bugs were addressed:

- The audio session is set to its `.playback` category **before** activation, so it doesn't briefly activate as `.soloAmbient` and skip the MPRemoteCommandCenter binding.
- The active item's metadata is pushed to `MPNowPlayingInfoCenter` **synchronously** at the start of `play()`, so iOS sees a populated tile when the lock screen first queries.

You don't need to do anything to opt in — both fixes are unconditional. They only reproduce on real devices (the simulator binds remote commands differently).
