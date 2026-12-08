# Player

## `setupPlayer(options)`

Accepts a [`PlayerOptions`](../objects/player-options.md) object.

A repeat call, including one made while setup is still running, resolves when
the first setup does and ignores its options. In development it also logs a
warning.

## `updateOptions(options)`

Accepts a [`UpdateOptions`](../objects/update-options.md) object. Updates
the configuration for the components.


⚠️ These parameters are different than the ones set using `setupPlayer()`.
Parameters other than those listed below will not be applied.

## `play()`

Plays or resumes the current track.

After `stop()`, `play()` restarts the current track from the beginning. If you
call `seekTo()` after `stop()`, playback starts from that position instead.

On iOS and web, `play()` with an empty queue does nothing. On Android it
latches `playWhenReady` instead, so the next `add()` starts playing without a
further `play()` call. On Android while casting, `play()` goes to the receiver,
so the next `add()` does not start playing.

## `pause()`

Pauses the current track.

## `stop()`

Stops playback. Behavior is the same as `TrackPlayer.pause()` where
`playWhenReady` becomes `false`, but instead of just pausing playback, the item
is unloaded. The queue and the current track are kept, so a later `play()`
restarts the current track.

This function causes any further loading / buffering to stop.

## `retry()`

Retries the current track when it stopped playing due to a playback error.

## `seekBy(offset)`

Seeks by a relative time offset in the current track.

| Param   | Type     | Description             |
| ------- | -------- | ----------------------- |
| offset | `number` | The offset in seconds |

**Returns:** `Promise<void>`

## `seekTo(seconds)`

Seeks to a specified time position in the current track.

| Param   | Type     | Description             |
| ------- | -------- | ----------------------- |
| seconds | `number` | The position in seconds |

**Returns:** `Promise<void>`

## `setVolume(volume)`

Sets the volume of the player.

| Param  | Type     | Description                       |
| ------ | -------- | --------------------------------- |
| volume | `number` | The volume in a range from 0 to 1 |

**Returns:** `Promise<void>`

## `getVolume()`

Gets the volume of the player (a number between 0 and 1).

**Returns:** `Promise<number>`

## `setRate(rate)`
Sets the playback rate

| Param  | Type     | Description                       |
| ------ | -------- | --------------------------------- |
| rate   | `number` | The playback rate where 1 is the regular speed |

**Note:** If your rate is high, e.g. above 2, you may want to set the track's `pitchAlgorithm` to something like `PitchAlgorithm.Voice`, or else the default pitch algorithm (which in `SwiftAudioEx` drops down to `AVAudioTimePitchAlgorithm.lowQualityZeroLatency`) will likely
drop words in your audio.

## `getRate()`

Gets the playback rate, where 1 is the regular speed.

**Returns:** `Promise<number>`

## `getProgress()`

Gets the playback [`Progress`](../objects/progress.md) of the active track.
**Synchronous** — reads from in-memory mirrors (≤ 250 ms staleness on
Android, exact on iOS/web). Throws if `setupPlayer()` has not been
called.

**Returns:** [`Progress`](../objects/progress.md)

## `isPlaying()`

Returns `true` iff the current `PlaybackState` is `State.Playing`.
**Synchronous** — same in-memory state mirror that backs
`usePlaybackState` / `useIsPlaying`. Throws if `setupPlayer()` has
not been called.

**Returns:** `boolean`

## `getPlaybackState()`

Gets the [`PlaybackState`](../objects/playback-state.md) of the player.

**Returns:** `Promise<`[PlaybackState](../objects/playback-state.md)`>`

## `getPlayWhenReady()`

Gets the current state of `playWhenReady`. **Synchronous**.

**Returns:** `boolean`

## `setPlayWhenReady(playWhenReady)`

Sets the `playWhenReady` flag.

`setPlayWhenReady(false)` has the same effect on playback as `pause()` on iOS,
Android and web.

`setPlayWhenReady(true)` has the same effect on playback as `play()` on iOS,
Android and web. After `stop()`, it restarts the current track the way
`play()` does. Two cases differ from `play()`:

- On Android while the playback state is `State.Error`,
  `setPlayWhenReady(true)` sets the flag and playback does not resume.
  `play()` reloads the current track and resumes. On iOS, both calls reload
  and resume.
- On an empty queue, `play()` does nothing on iOS and web, while
  `setPlayWhenReady(true)` still latches `playWhenReady` on iOS and Android,
  and web ignores it. On iOS while CarPlay is connected,
  `setPlayWhenReady(true)` also shows the CarPlay Now Playing screen with
  nothing playing, and `play()` does not. On Android while casting, both
  calls go to the receiver, so the next `add()` does not start playing.

| Param  | Type     | Description                       |
| ------ | -------- | --------------------------------- |
| playWhenReady | `boolean` | A boolean representing if you want `playWhenReady` set or not. |

## Progress Sync

The library can periodically POST the current playback position to a
configurable HTTP endpoint and persists the last-known per-track
position in a native key-value cache so a hard kill doesn't lose where
the user was. See [`docs/progress-sync.md`](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/progress-sync.md) for
the full design.

### `configureProgressSync(config | null)`

Start / replace / stop the progress-sync scheduler. Pass a
[`ProgressSyncConfig`](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/progress-sync.md#options) or `null` to
disable. Throws when `config.endpoint` is missing.

### `getLastKnownPosition(trackId)`

Returns the persisted `{positionSec, durationSec, updatedAt}` for
`trackId`, or `null` if no entry exists. Reads survive process kill —
the common use is "resume from where the user left off" at app launch.

**Returns:** `Promise<PersistedProgress | null>`

### `flushProgressSync()`

Force-flush the latest sample to the endpoint, bypassing the interval
throttle. Call from your `AppState=background` handler so iOS doesn't
suspend the JS runtime before the final POST.

**Returns:** `Promise<void>`

### `clearLastKnownPosition(trackId | null)`

Drop the persisted entry for `trackId`, or every entry when passed
`null`.

**Returns:** `Promise<void>`
