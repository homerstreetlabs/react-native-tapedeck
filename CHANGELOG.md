# Changelog

## 7.1.0 (2026-09-21)

Both known issues from 7.0.0 are resolved. Two related defects remain and are recorded under known issues below. Both fixes were written from this fork's own code.

### Fixed, web

- `setPlayWhenReady(false)` pauses the audio element. It used to clear the flag and leave the audio playing, so `getPlayWhenReady()` reported `false` while the track kept going. Before `setupPlayer()`, `setPlayWhenReady(false)` used to resolve silently. It now rejects, as `setPlayWhenReady(true)` and every other control method already did.

### Fixed, Android

- After `stop()`, `setPlayWhenReady(true)` resumes playback, restarting the current track the way `play()` does. It used to set the flag and leave the player stopped, so `getPlayWhenReady()` returned `true` while `getPlaybackState()` stayed stopped and the position never moved.
- After that resume, a later `play()` continues from the current position instead of jumping back to the start. The resume consumes the restart that `stop()` arms, the same way `play()` does.

### Added

- `CHANGELOG.md` ships inside the published package, so release notes can be read from `node_modules`. Earlier versions did not include it.

### Known issues

- On Android while the playback state is `State.Error`, `setPlayWhenReady(true)` sets the flag and playback does not resume, because only `play()` reloads the current track. iOS reloads on either call. This predates 7.0.0.
- On iOS while CarPlay is connected, `setPlayWhenReady(true)` on an empty queue shows the CarPlay Now Playing screen with nothing playing, where `play()` does not. This predates 7.0.0.

## 7.0.0 (2026-09-21)

Four runtime behaviours change for existing callers, which is why this is a major version. The rest of the release is defect fixes across iOS, Android and web.

Upstream 5.x is closed source and not Apache-2.0. Every fix here was written from this fork's own code. Nothing was ported.

### Breaking changes

**`play()` on an empty queue no longer starts later playback on iOS or web.** It is now a no-op on both. On Android it still latches `playWhenReady`, so the next `add()` begins playing without a further `play()` call, except while a Cast session is connected, where the command goes to the receiver instead. If your code calls `play()` to prime the player before adding tracks, that pattern now behaves differently per platform.

**`stop()` followed by `play()` restarts the current track from the beginning on Android and web.** Android previously resumed from its last position and web did nothing. The queue and the current track are kept, so a `seekTo()` issued after `stop()` takes effect instead of the restart. If you use `stop()` as a heavier `pause()`, review those call sites.

**A repeat `setupPlayer()` call resolves instead of rejecting.** It resolves when the first setup does, including when called while the first is still running, and it ignores the second call's options. In development it logs a warning. Remove any `try`/`catch` that depended on the rejection, and note that options passed to a second call are silently discarded.

**`stopForegroundGracePeriod` now defaults to 600 seconds instead of 5.** Values above 600 are clamped, `0` leaves the foreground as soon as playback pauses, and fractions truncate to whole seconds. The value persists when a later `updateOptions` omits it, and a new value does not change a period already running. A paused Android service may also leave the foreground on media3's own timeout. If you relied on the old 5 second default, a paused notification now persists far longer.

### Changed

- `setQueue()` accepts `AddTrack[]` rather than `Track[]`, and resolves imported assets the way `add()` already did. `AddTrack` is wider than `Track`, so existing calls continue to compile.

### Added

- `Spec` is exported from `NativeTrackPlayer.web.ts`, so the type resolves under `.web` module suffixes.
- A device scenario harness in the example app, with a host collector for running scripted playback sequences on the iOS simulator and the Android emulator.

### Fixed, iOS

- Lock screen elapsed time advances on every publish rather than going stale.
- Lock screen playback rate and elapsed time stay present when a new item loads.
- Artwork from a superseded download no longer replaces the current track's image.
- Remote commands are applied on the main thread only when they actually change.
- Synchronous getters are ordered after pending `TrackPlayer` calls, closing an unlocked cross-thread read of the queue.
- Pending state callbacks are delivered before `stop()` and `unload()` return.
- Wrapper state changes are delivered after the state barrier.
- Late playing callbacks are ignored once the item is unloaded, so a reset queue no longer emits ghost events.
- A paused one-item repeat queue stays paused when skipped.
- Inserting before the current item shifts the current index in a one-item queue.
- Cache and preload swap-in items are started and observed, so the queue advances at the end of a swapped item.
- The AirPlay route picker and the Cast button each mount as their own content view.

### Fixed, Android

- `QueuedAudioPlayer.move` keeps its queue mirror in step with ExoPlayer on downward moves.
- `setupPlayer()` rejects when the service bind fails rather than hanging.
- The playback service task starts at `setupPlayer()`, once per React context rather than once per service instance.
- `updateNowPlayingMetadata()` no longer rewrites the queued track.

### Fixed, cross-platform

- Live items snap to the live edge on `setPlayWhenReady()` and on web media keys, not only on `play()`. On Android the stream must also report a live window.
- Web keeps the active track across `stop()` and queue edits.

### Known issues

Two pre-existing defects are documented but not fixed in this release. Both predate 6.1.1.

- On web, `setPlayWhenReady(false)` clears the flag without pausing the audio element. Call `pause()` instead.
- On Android after `stop()`, `setPlayWhenReady(true)` sets the flag without resuming playback, because only `play()` prepares the player. Call `play()` instead. iOS is unaffected.

### Internal

- CI runs on GitHub-hosted runners, with path filters and a draft-PR guard so native builds run only when the relevant sources change.
- The pre-push hook searches tracked files rather than the working tree.
