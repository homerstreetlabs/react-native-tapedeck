# Changelog

## 9.0.3 (2026-12-25)

- On iOS with `minBuffer` set, a track that runs out of audio on a slow connection waits in the `buffering` state and plays on when more has arrived. It used to pause for good, with `playWhenReady` set to false. A pause during the wait, from the app or from outside it, still pauses.

## 9.0.2 (2026-12-25)

- On iOS, the playing track stays the active one after `move()`. Moving another track across it made a different track count as active, so `getActiveTrackIndex()`, `getActiveTrack()` and the next skip or track change were wrong. Moving the playing track with a `toIndex` past the end left no active track.
- On iOS, `move()` in a queue of one track no longer restarts the track.
- On iOS, the first `PlaybackActiveTrackChanged` after a `move()`, or after an `add()` or `remove()` before the active track, reports the current position of the previous track as `lastIndex`, as on Android.
- On iOS, `remove()` with a repeated index removes each track once, as on Android. It used to remove the wrong tracks, or freeze the app when the repeat found no track, as with `remove([0, 0])` in a queue of one track.
- On Android, `getActiveTrackIndex()` is right immediately after a `move()`, and after an `add()` or `remove()` before the active track. It used to keep the old index until the next track change.
- On iOS with the audio cache on, a skip that comes right after another queue change plays the right track. It could play the audio of another track, or crash the app when skips came quickly.
- On iOS with the audio cache on, or after `preloadNext()`, `skip()` with a start position starts there. It used to start at 0.
- On iOS with the audio cache on, a track keeps playing when its download breaks off or hangs part-way. It used to end early as if it had finished, or fail. The player now plays what it has and then continues from the same position without the cache.
- On iOS, `getProgress()` no longer blocks the JS thread while a slow server has not answered yet. The duration is 0 until it is known.
- On iOS, a seek made while a track loads no longer applies to the next track when the app skips before the load finishes.
- On iOS, the last `PlaybackProgressUpdated` comes before the `paused` or `ended` `PlaybackState`, so an app that saves the position on that state has the final one.
- The types resolve with React Native 0.88 and later, which no longer exports the internal paths the library imported them from.

## 9.0.1 (2026-12-08)

- Fixed an Android crash ("Session ID must be unique") when the playback service stopped before `setupPlayer` ran and then started again in the same process. This happened when Android Auto disconnected and reconnected before the app was opened, and after the app was swiped away. A car that reconnects now controls the new session and not the stopped one.

## 9.0.0 (2026-12-07)

The library is renamed to `react-native-tapedeck` and now lives at https://github.com/homerstreetlabs/react-native-tapedeck. This is a breaking change for an app that used an earlier package name.

- The npm package is `react-native-tapedeck`. Change the dependency, every import and the Expo config plugin name.
- The CocoaPods pod is `react-native-tapedeck`, and the Cast subspec is `react-native-tapedeck/Cast`.
- The Android package is `com.homerstreetlabs.tapedeck`. The Android Auto cold-start flag is `com.homerstreetlabs.tapedeck.AUTO_START_JS`, and the Gradle property for Cast is `react_native_tapedeck_enable_cast`.
- Native classes with the `RNAudioPlayer` prefix now have the `RNTapedeck` prefix, for example `RNTapedeckCarPlaySceneDelegate`. Run a prebuild, or update `Info.plist` and the app delegate by hand.
- Cached audio is kept: the cache folders keep their earlier names. The Android Auto browse snapshot and the saved cache settings are stored under new names, so the app must publish its browse tree and cache configuration once after the upgrade, as it does on a first launch.
- The example app no longer shows a sponsor card.
- The example apps play new sample tracks that their artists released under CC0. `docs/static/example/SOURCES.md` lists each one. The earlier sample music and the logo of the original project are removed from the repository.

## 8.2.0 (2026-12-07)

A remote command now works without a listener for it, which changes what an app that registered none sees: its lock-screen, notification, headset and car buttons used to do nothing, and now control playback. An app that listens for a command is not affected.

### Added

- Remote commands without a listener are carried out by the player, on iOS, Android and web. A play, pause, play/pause, stop, next, previous, seek or jump command from the lock screen, Control Center, the notification, a headset, a car or the browser's media controls used to be only sent as its `Remote*` event, so it did nothing in an app with no listener for that event, or before JS had registered one. With a listener, only the event is sent, as before. On Android while casting, the player carries the command out on the receiver.
- On Android, a remote command that arrives while JS is not running and the queue is empty starts the playback service and is delivered once it has registered its listeners. That covers a play from a headset, an assistant or a car after the app's process was killed. A command nobody picks up is dropped after 15 seconds. A request from the system that only asks what to show on its resume card is not reported as `PlaybackResume`.
- While the promise of an async event listener is pending, the app is kept awake for up to 5 seconds, with a wake lock on Android and a background task on iOS. A listener that awaits before it calls `play()` now runs with the screen off.
- Android Auto can show a folder's children as a list or a grid: `childrenStyle: { browsable?, playable? }` on a browsable `BrowseNode`, and `setBrowseTree(rootId, resolver, { childrenStyle })` for the root. The style is kept with the browse tree for cold starts. CarPlay ignores it.
- On Android, a request to prepare an item or a search, which loads without starting, sends no event. `RemotePlayId` and `RemotePlaySearch` are sent when a play request arrives, or when a play follows a prepare within 5 seconds.
- On Android Auto, voice search sends `RemotePlaySearch` with `query`, `focus`, `title`, `artist`, `album` and `playlist`, and tapping a queue item sends `RemoteSkip` with the index, or skips when there is no listener.
- `getBrowseTreeInfo()` returns `publishCount`, the number of times the current root id was published, counted across launches.
- On web, the browser's media controls can stop, skip to the next or previous track, seek and jump. `forwardJumpInterval` and `backwardJumpInterval` set how far the jump controls move.
- On iOS, `preloadNext()` reports `PreloadFailed` with reason `unknown` for a live stream or an HLS or DASH track it skips, as Android does.

### Changed

- On iOS with `iosNextPreviousCommandsSkip`, the next and previous commands jump once. The player used to jump and also send `RemoteJumpForward` / `RemoteJumpBackward`, so a listener that seeks jumped twice. Now the listener does the seek when there is one, and the player when there is none.
- On iOS, the play/pause toggle plays when the player is stopped, has finished the queue, has failed, or has a loaded track that was never played. It used to send `RemotePause` in those states, so a headset press could not start playback.
- On iOS, cache hits and misses are counted once per play, preload or prefetch, as documented, instead of once per byte range. The cache index is written once per play.
- On iOS, a URL that redirects to an HLS or DASH playlist plays without the cache, and `prefetch()` of it rejects. It used to be cached as audio and then stall.

### Fixed, iOS

- A CarPlay list that has no rows yet shows the rows of the last good answer when the browse resolver answers `{ kind: 'unavailable' }`. Before, an answer that arrived before CarPlay had drawn those rows, as on a cold launch without a network, showed the message in their place.
- A browse answer that arrives after the 10 second timeout updates the lists on screen. Before, it only refreshed the snapshot for the next request, so a slow `unavailable` answer never showed its message and slow rows appeared only after the next refresh.
- A playback failure fires `PlaybackError` once instead of twice.
- A track that fails after it started loading, such as an HLS stream whose segments are missing, reports `PlaybackError` and the error state instead of buffering without end.
- A possible crash when the player fails before its first track has loaded.
- Preloading sends the track's `headers` and `userAgent`, so a protected URL preloads and plays when it becomes current.
- With the audio cache on, requests send the track's `userAgent`.

### Fixed, Android

- Tapping a playable item in Android Auto sends `RemotePlayId` with the item's `id` and `extras`, also after the app's process was killed. `extras` used to be dropped on the way to the car.
- `updateMetadataForTrack()` with only some fields, and a stream title on a radio stream, no longer clear the track's other fields in the notification, on the lock screen and in Android Auto.
- A track without artwork no longer publishes the artwork URI `null`, and the album now reaches the notification and the media session.
- After `load()` on a queue that has tracks, `getQueue()`, `getActiveTrack()` and `PlaybackActiveTrackChanged` name the new track instead of the one it replaced.
- `remove()` with a repeated index removes each track once. It used to remove the wrong tracks, or reject on a one-track queue.
- On Android 12 and below, a media button press that starts the playback service is handled once. It used to be handled twice, so a play/pause press toggled back.
- `clearCache()` called before `configureAudioCache()` also deletes a custom cache directory configured in an earlier launch.

### Fixed, web

- Pausing from the browser's or the system's media controls pauses the player: `getPlayWhenReady()` turns false, `PlaybackPlayWhenReadyChanged` fires and the next skip no longer starts playback by itself.
- `getAudioRoute()` and `getAudioRouteAsync()` no longer throw; they report no devices. The audio cache functions no longer throw either: `getCacheStats()` reports an empty cache and `prefetch()` rejects with `prefetch_failed`.
- A playback error emits `PlaybackError`.

## 8.1.0 (2026-12-06)

### Added

- Opt-in JS start for CarPlay: the `carPlay.autoStartJs` option of the Expo config plugin. When CarPlay launches an app that starts React Native from its window scene delegate (Expo SDK 58 and later), no JS ran until the app was opened on the phone, so lists stayed at the last snapshot or empty and a tapped item did not play. With the option on, the CarPlay scene delegate asks the app delegate to start React Native through `audioPlayerStartJavaScriptForCarPlay`, and the window scene delegate shows that window when the app is opened. Off by default.
- A browse resolver can answer with a `BrowseMessage` in place of children, so a CarPlay list says why it has nothing to show. `{ kind: 'empty', title, subtitle? }` states that the list has no items: CarPlay removes the rows it showed, closes lists opened from them and shows the message, also on the next launch until the resolver answers again. `{ kind: 'unavailable', title, subtitle? }` states that loading failed: rows already on screen stay, and the message shows only when there are none. `[]` keeps its meaning and leaves the list as it is. Android Auto has no per-list message, so both kinds behave like `[]` there.

### Fixed, iOS

- JS timers run while the app is on the CarPlay screen with no window in the foreground on the phone. In that state `setTimeout` and `setInterval` callbacks never fired until the app was opened on the phone, so a retry backoff, a request timeout or a periodic sync stalled for the whole drive. React Native runs timers from a display link while the application is active, the CarPlay scene keeps it active, and a display link does not tick without a phone window on screen. While a CarPlay scene is connected, the library now puts React Native's timer module in its background mode, which uses a run loop timer, when the last phone window leaves the foreground, and back when one returns. It calls the module's own handlers and posts no notification, so no other code in the app is told that anything changed. The module and its handlers are internal to React Native and are looked up by name; if a React Native version renames them, the fix turns itself off.

## 8.0.2 (2026-11-09)

### Fixed, iOS

- After the queue ends with `RepeatMode.Off`, the player stays ended instead of falling to paused or ready by itself, so `play()` restarts the track from the start. This happened with long mp3s whose estimated duration runs past where they stop, such as podcast episodes played from a local file. The player then showed paused or playing while stuck at the end, and `play()` did nothing.

## 8.0.1 (2026-11-09)

### Fixed, cross-platform

- After the queue ends with `RepeatMode.Off`, `play()` and `setPlayWhenReady(true)` restart the last track from the start (Android: its default position) instead of doing nothing. On iOS, a seek while ended also leaves the ended state.

## 8.0.0 (2026-10-02)

Two runtime behaviours change for existing callers, and Android now has to be compiled against API level 36, which is why this is a major version. The rest of the release adds async listeners, a reason on track changes and cold-start car browsing, and fixes defects across iOS, Android and web.

### Breaking changes

**`PlaybackActiveTrackChanged` fires on every repeat-one loop.** On all platforms, each loop of a track playing with `RepeatMode.Track` now fires the event with `reason: 'repeat'`, with the same track as `track` and `lastTrack`. A queue of one track looping with `RepeatMode.Queue` fires the same way. Before, iOS, Android and web fired nothing on a loop. If a listener treats every event as a new track, for example for play counts, check `event.reason`.

**An end-of-track sleep timer counts a repeat-one loop as the end of the track.** A timer armed on a repeating track used to never fire. It now pauses at the end of the current loop.

**Android requires `compileSdkVersion` 36.** media3 is upgraded from 1.8.0 to 1.11.1, whose libraries require it. React Native 0.83 apps already compile against 36. The library's own default `TrackPlayer_compileSdkVersion` is raised from 35 to 36.

### Added

- `reason` on `PlaybackActiveTrackChanged`: `auto` when the previous track finished and playback moved on, `seek` for a skip or jump, `repeat` for a loop, and `playlistChanged` when the queue was edited, replaced or reset. The field is optional in the type, so hand-built payloads still compile. The `ActiveTrackChangedReason` type is exported.
- `PlayerEventListener<T>`, the listener type `addEventListener` takes. Listeners may be `async`. A rejected promise is caught instead of surfacing as an unhandled rejection, and in development it is logged with the event's name. `useTrackPlayerEvents` accepts async handlers too.
- `Event.BrowseRefreshRequested`, fired with `{ platform, package? }` when Android Auto starts browsing and when CarPlay connects, so the app can publish fresh content.
- `getBrowseTreeInfo()`, which tells you whether a persisted browse root exists, and its id.
- Opt-in cold start for Android Auto: the `com.homerstreetlabs.tapedeck.AUTO_START_JS` application meta-data flag, or `androidAuto.autoStartJs` in the Expo config plugin. When Android Auto browses an app whose process was killed, the playback service is started so `registerPlaybackService` runs. Off by default.

### Changed

- The browse root is persisted on Android and iOS, and CarPlay's tabs on iOS, along with a bounded snapshot of the last lists the app provided. Android Auto and CarPlay show those lists on a cold start, before JavaScript runs, and replace them when the app answers again.
- Browse requests that JavaScript does not answer time out after 10 seconds on both platforms. They are answered from the snapshot, or with an empty list. Before, they could wait forever.
- On Android, calls made right after `setupPlayer()` while the playback service is still binding wait for it, up to 10 seconds, and then run in order. They used to reject with `player_not_initialized`, so a non-awaited `setupPlayer(); add(); play()` stayed silent. Calls made before any `setupPlayer()` still reject.
- `prefetch()` rejects with `prefetch_failed` for a response without a `Content-Length`, such as a live radio stream, instead of downloading without end. It also rejects for an HTTP error status and for a download that ends early. On iOS a playlist or manifest response rejects too.
- On iOS with caching enabled, a response the cache cannot serve no longer stalls. That covers a playlist or manifest, a live stream without a `Content-Length`, and an HTTP error status. The track falls back to uncached playback, or the error is reported. Only complete downloads are kept.

### Fixed, iOS

- The player no longer removes `MPRemoteCommandCenter` targets that other libraries or the app's own native code added. It used to clear every target on a command the first time it enabled it. Its own targets are removed when the module is torn down, so a JS reload no longer stacks a second set.
- The caching resource loader finishes each request once its range is delivered, never sends bytes past the requested range, fails pending requests as soon as the download fails, and starts a fresh download for the next request instead of hanging. Downloads are cancelled when their asset is released, and the session no longer leaks.
- Cached entries carry a UTI content type instead of a MIME type, and keep it on disk hits.
- Preloaded tracks are cached under the track's cache key, so a `cacheKeyTransform` no longer makes playback download them again.
- CarPlay updates lists in place when the app publishes a new browse tree. Before, every update rebuilt each screen and sent the driver back to the first tab. A pushed list goes back only when its item was removed or renamed.
- Browse node `extras` reach native, so a CarPlay tap carries them in `RemotePlayId`.
- `clearCache()` deletes the cache on disk when the cache has not been configured in the current launch, as on Android.

### Fixed, Android

- Invalid arguments reject the call instead of crashing the app. That covers `skip()` with an out-of-range index, `move()` with a bad index, `remove()` with a non-integer index and an unknown capability in `updateOptions()`. Any other error thrown inside a call also rejects it now.
- Calls made right after `reset()` without awaiting it are no longer wiped. `reset()` used to pause for 300 ms before clearing the queue, so a following `setQueue()`, `add()` or `play()` was undone. The new queue also keeps its own titles. Metadata raised for the replaced track no longer lands on the track that took its place.
- `lastIndex` and `lastTrack` on `PlaybackActiveTrackChanged` describe the track that was actually active before. They used to be the queue neighbour of the new track, which was wrong after a jump, in shuffle and after a removal. They are also kept when the active track is removed and the queue becomes empty.
- Media keys send `interval` with `RemoteJumpForward` and `RemoteJumpBackward`. They sent no payload before. Every jump event now keeps fractional seconds, and an interval of 0 or less falls back to 15 seconds.
- The notification's Previous and Next buttons follow their own capabilities. They were swapped, so enabling only `SkipToNext` showed a Previous button. Each button also keeps its side: Previous and Jump Backward on the left, Next and Jump Forward on the right, whichever of them are enabled. Jump buttons show the 5, 10, 15 or 30 second icon for those intervals.
- Button changes from `updateOptions()` reach Android Auto and Automotive, not only the notification.
- Stream titles from stations that send Windows-1252 show curly quotes, dashes and other punctuation instead of invisible control characters.
- The reported position of a live stream no longer jumps backwards while it buffers. It still resets on seeks and track changes.
- `clearCache()` deletes the cache on disk when the cache has not been configured in the current launch. It used to return without deleting anything.
- `prefetch()` downloads from the URL you pass and stores the bytes under the key from `cacheKeyTransform`. iOS does the same. Before, a transform that strips a token sent the stripped URL to the server.
- Debug logging is limited to debuggable apps and set up once per process. Release builds logged every library log line, and a recreated service duplicated each one.
- An end-of-track sleep timer no longer expires as soon as it is armed. It used to count the last track change, which happened before the timer was set.
- media3 1.11.1 fixes a crash where Android killed the app because the playback service did not start in the foreground in time.

### Fixed, web

- `PlaybackActiveTrackChanged` carries `reason` and fires on repeat-one loops, matching iOS and Android.
- Production builds no longer log a warning every time the queue ends. The remaining warnings and the error debug line print only in development.

### Known issues

- When a controller such as a voice assistant or a Bluetooth remote sends play and then disconnects immediately, Android may stay silent. Remote play is delivered to JavaScript, and the service may stop before JavaScript handles it. This predates 8.0.0.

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
