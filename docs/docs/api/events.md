---
sidebar_position: 1
---

# Events

All event types are made available through the named export `Event`:

```ts
import { Event } from 'react-native-tapedeck';
```

## Player

### `PlaybackState`
Fired when the state of the player changes.

| Param | Type     | Description   |
| ----- | -------- | ------------- |
| state | [State](./constants/state.md) | The new state |

### `PlaybackActiveTrackChanged`

The new event also includes the full track objects for the newly active and last tracks.

| Param    | Type     | Description                               |
| -------- | -------- | ----------------------------------------- |
| lastIndex | `number`  \| `undefined` | The index of previously active track. |
| lastTrack | `Track` \| `undefined` |   The previously active track or `undefined` when there wasn't a previously active track. |
| lastPosition | `number` | The position of the previously active track in seconds.|
| index | `number` \| `undefined` | The newly active track index or `undefined` if there is no longer an active track.|
| track | `Track` \| `undefined` | The newly active track or `undefined` if there is no longer an active track.|
| reason | `'auto'` \| `'seek'` \| `'repeat'` \| `'playlistChanged'` \| `undefined` | Why the active track changed. See below. The player always sets it; it is optional in the type only so hand-built payloads (for example test fixtures) can leave it out. |

`lastIndex` / `lastTrack` describe the track that was active before this
event, not the queue neighbour of the new track: after jumping from index 0
to index 5 the event carries `lastIndex: 0`. If the previous track has since
moved in the queue, `lastIndex` is its current position; if it was removed,
`lastIndex` is the position it had and `lastTrack` is still set. Both are
`undefined` when no track was active before this event, such as when the
first track is added to an empty queue (including right after `reset()`).

| `reason` | When | Notes |
| -------- | ---- | ----- |
| `auto` | The previous track finished and playback moved on by itself. | Includes moving to the next track in `RepeatMode.Queue`. |
| `seek` | A skip or jump selected another track: `skip`, `skipToNext`, `skipToPrevious`, or a remote next / previous handled by your app. | |
| `repeat` | A track playing with `RepeatMode.Track` looped back to its start, or a queue of one track looped with `RepeatMode.Queue`. | Fires once per loop. `index` equals `lastIndex`, `track` equals `lastTrack`, and `lastPosition` is roughly the track's duration. |
| `playlistChanged` | The queue was edited, replaced or reset, or the active track was removed. | When the queue becomes empty, `index` and `track` are `undefined` while `lastIndex`, `lastTrack` and `lastPosition` still describe the track that was playing. The event is also re-sent with this reason when the player re-publishes the current track without a change, for example when a Cast session starts or ends; in that case `index` / `track` are the current track. |

Code that only cares about a different track becoming active can ignore
`reason === 'repeat'`.

### `PlaybackQueueEnded`
Fired when the queue reaches the end.

| Param    | Type     | Description                               |
| -------- | -------- | ----------------------------------------- |
| track    | `number` | The previous track index. Might be null      |
| position | `number` | The previous track position in seconds    |

### `PlaybackProgressUpdated`

⚠️ Note: This event is only emitted if you specify a non-zero `progressUpdateEventInterval` value in your player options.

Fired at the `progressUpdateEventInterval` if the player is playing _and_ if a `progressUpdateEventInterval` has been specified.

| Param       | Type     | Description       |
| ----------- | -------- | ----------------- |
| position    | `number` | See [`getProgress`](./functions/player.md#getProgress)                 |
| duration    | `number` | See [`getProgress`](./functions/player.md#getProgress)                 |
| buffered      | `number` | See [`getProgress`](./functions/player.md#getProgress)  |
| track       | `number` | The current index in the queue of the track.                           |

### `PlaybackError`
Fired when an error occurs.

| Param   | Type     | Description       |
| ------- | -------- | ----------------- |
| code    | `string` | The error code    |
| message | `string` | The error message |

### `PlaybackPlayWhenReadyChanged`

Fired when the `playWhenReady` property is changed.

| Param         | Type     | Description                           |
| ------------- | -------- | ------------------------------------- |
| playWhenReady | `boolean` | The current value of `playWhenReady` |

----

## Media Controls

These events come from the lock screen, the notification, a headset, a car,
or the browser's media controls on web.

When your app has no listener for `RemotePlay`, `RemotePause`, `RemoteStop`,
`RemoteNext`, `RemotePrevious`, `RemoteSeek`, `RemoteJumpForward` or
`RemoteJumpBackward`, the player carries that command out itself. While a
listener is registered, the player only delivers the event, and your listener
decides what happens. See [Remote Events](../basics/playback-service.md#remote-events).

### `RemotePlay`
Fired when the user presses the play button. Only fired if the [`Capability.Play`](./constants/capability.md) is allowed.

### `RemotePlayId`
Fired when the user taps a playable item in Android Auto or CarPlay. Load and play the item in your listener; the player does not do it for you.

| Param  | Type     | Description   |
| ------ | -------- | ------------- |
| id     | `string` | The `id` of the tapped browse item |
| extras | `object` \| `undefined` | The `extras` of the tapped browse item, when it has any |

### `RemotePlaySearch`
Fired when the user searches for a track (usually voice search). Required for Android Auto support. Only fired if the [`Capability.PlayFromSearch`](./constants/capability.md) is allowed.

Every parameter except `query` is optional and may not be provided.
In the case where `query` is empty, feel free to select any track to play.

| Param    | Type     | Description   |
| -------- | -------- | ------------- |
| query    | `string` | The search query |
| focus    | `string` | The focus of the search. One of `artist`, `album`, `playlist` or `genre` |
| title    | `string` | The track title |
| artist   | `string` | The track artist |
| album    | `string` | The track album |
| genre    | `string` | The track genre |
| playlist | `string` | The track playlist |

### `RemotePause`
Fired when the user presses the pause button. Only fired if the [`Capability.Pause`](./constants/capability.md) is allowed or if there's a change in outputs (e.g.: headphone disconnected).

### `RemotePlayPause` (Android Only)
Fired on android when Android emits the [`KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE`](https://developer.android.com/reference/android/view/KeyEvent#KEYCODE_MEDIA_PLAY_PAUSE).

Without a listener for it, Android delivers the toggle as `RemotePlay` or `RemotePause`. On iOS the toggle always arrives as `RemotePlay` or `RemotePause`: it plays when playback is not requested or the player is stopped, ended or failed, and pauses otherwise.

### `RemoteStop`
Fired when the user presses the stop button. Only fired if the [`Capability.Stop`](./constants/capability.md) is allowed.

### `RemoteSkip`
Fired when the user skips to a track in the queue. Only fired if the [`Capability.Skip`](./constants/capability.md) is allowed.

| Param | Type     | Description   |
| ----- | -------- | ------------- |
| index | `number` | The track index  |

### `RemoteNext`
Fired when the user presses the next track button. Only fired if the [`Capability.SkipToNext`](./constants/capability.md) is allowed.

### `RemotePrevious`
Fired when the user presses the previous track button. Only fired if the [`Capability.SkipToPrevious`](./constants/capability.md) is allowed.

### `RemoteSeek`
Fired when the user changes the position of the timeline. Only fired if the [`Capability.SeekTo`](./constants/capability.md) is allowed.

| Param    | Type     | Description   |
| -------- | -------- | ------------- |
| position | `number` | The position to seek to in seconds |

### `RemoteSetRating`
Fired when the user changes the rating for the track. Only fired if the [`Capability.SetRating`](./constants/capability.md) is allowed.

| Param  | Type     | Description   |
| ------ | -------- | ------------- |
| rating | Depends on the [Rating Type](./constants/rating.md) | The rating that was set |

### `RemoteJumpForward`
Fired when the user presses the jump forward button. Only fired if the [`Capability.JumpForward`](./constants/capability.md) is allowed.

| Param    | Type     | Description   |
| -------- | -------- | ------------- |
| interval | `number` | The number of seconds to jump forward. It's usually the `forwardJumpInterval` set in the options. |

On iOS with `iosNextPreviousCommandsSkip`, the next track command also sends
this event. Without a listener the player jumps forward itself. With one, your
listener does the seek, for example with `TrackPlayer.seekBy(interval)`.

### `RemoteJumpBackward`
Fired when the user presses the jump backward button. Only fired if the [`Capability.JumpBackward`](./constants/capability.md) is allowed.

| Param    | Type     | Description   |
| -------- | -------- | ------------- |
| interval | `number` | The number of seconds to jump backward. It's usually the `backwardJumpInterval` set in the options. |

On iOS with `iosNextPreviousCommandsSkip`, the previous track command also
sends this event. Without a listener the player jumps backward itself. With
one, your listener does the seek, for example with
`TrackPlayer.seekBy(-interval)`.

### `RemoteLike` (iOS only)
Fired when the user presses the like button in the now playing center. Only fired if the `likeOptions` is set in `updateOptions`.

### `RemoteDislike` (iOS only)
Fired when the user presses the dislike button in the now playing center. Only fired if the `dislikeOptions` is set in `updateOptions`.

### `RemoteBookmark` (iOS only)
Fired when the user presses the bookmark button in the now playing center. Only fired if the `bookmarkOptions` is set in `updateOptions`.

### `RemoteDuck`
Fired when the audio is interrupted. For example when a phone call arrives,
a clock or calender sounds, or another app starts playing audio.

We recommend to set `autoHandleInterruptions: true` in
`TrackPlayer.setupPlayer`. This way toggling playback is handled automatically.

By default `autoHandleInterruptions` is set to `false` (default) in
`TrackPlayer.setupPlayer`, which means your app is expected to respond to this
event in the following situations:
- When the event is triggered with `paused` set to `true`, on Android playback
  should be paused. When `permanent` is also set to `true`, on Android the
  player should stop playback.
- When the event is triggered and `paused` is set to `false`, the player may
  resume playback.

| Param     | Type      | Description                                  |
| --------- | --------- | -------------------------------------------- |
| paused    | `boolean` | On Android when `true` the player should pause playback, when `false` the player may resume playback. On iOS when `true` the playback was paused and when `false` the player may resume playback. |
| permanent | `boolean` | Whether the interruption is permanent. On Android the player should stop playback.  |


## Preloading

These events report on the tracks that `preloadNext()` prepares.

### `PreloadProgress`
Fired while a track loads, about 10 times a second.

| Param      | Type     | Description |
| ---------- | -------- | ----------- |
| trackIndex | `number` | Queue index of the track |
| bytesLoaded | `number` | Bytes loaded so far |
| bytesTotal | `number` \| `undefined` | Total bytes, when known |

### `PreloadCompleted`
Fired when a track has finished preloading.

| Param      | Type     | Description |
| ---------- | -------- | ----------- |
| trackIndex | `number` | Queue index of the track |

### `PreloadFailed`
Fired when a track fails to preload or is not preloaded. On iOS this includes
a track that is skipped because it is a live stream or an HLS or DASH
manifest.

| Param      | Type     | Description |
| ---------- | -------- | ----------- |
| trackIndex | `number` | Queue index of the track |
| reason     | `string` | Why the track was not preloaded |
| error      | `string` \| `undefined` | A message from the platform, for some failures |

## Car browsing (Android Auto / CarPlay)

### `BrowseChildrenRequested`
Fired when Android Auto or CarPlay asks for the children of a browse-tree node.
`TrackPlayer.setBrowseTree(rootId, resolver)` listens for this event and answers
it with your resolver, so most apps never handle it directly.

| Param     | Type     | Description |
| --------- | -------- | ----------- |
| parentId  | `string` | Node whose children are requested. `"search:<query>"` for searches. |
| requestId | `number` | Correlates the answer with the request. |
| query     | `string` | Raw search query, only for `"search:"` requests. |

### `BrowseRefreshRequested`
Fired when a car starts browsing the app: on Android when a media browser client
(Android Auto) asks the browser service for its root, on iOS when a CarPlay
interface controller connects. It fires at most once per connection, and only
while the JS runtime is running.

Refresh the content your resolver serves, then call `setBrowseTree` again with
the same root id. Android Auto drops its cached lists and asks again; CarPlay
keeps its navigation stack and updates the visible lists in place.

```ts
TrackPlayer.addEventListener(Event.BrowseRefreshRequested, async ({ platform }) => {
  await refreshLibrary();
  await TrackPlayer.setBrowseTree('root', resolveBrowse);
});
```

| Param    | Type                   | Description |
| -------- | ---------------------- | ----------- |
| platform | `'android'` \| `'ios'` | Platform whose car surface started browsing. |
| package  | `string`               | Android only. Package of the connecting browser client, e.g. `com.google.android.projection.gearhead`. |

## Metadata

### `AudioCommonMetadataReceived`
Fired when the current track receives metadata encoded in - static metadata not tied to a time. Usually received at start.

Received data will be [`AudioCommonMetadataReceivedEvent`](./api/objects/metadata.md).

### `AudioTimedMetadataReceived`
Fired when the current track receives metadata encoded in - dynamic metadata tied to a time. Events may be emitted over time.

Received data will be [`AudioMetadataReceivedEvent`](./api/objects/metadata.md).

### `AudioChapterMetadataReceived` (iOS only)
Fired when the current track receives metadata encoded in - chapter overview data. Usually received at start.

Received data will be [`AudioMetadataReceivedEvent`](./api/objects/metadata.md).

### `MediaMetadataChanged`

Fired when the **effective** metadata view of the active queue item changes —
either because incoming stream metadata (ICY / ID3 / common-metadata) merged
into the active item in place, or because the host app called
`updateMetadataForTrack(currentIndex, …)`.

Distinct from `AudioCommonMetadataReceived` (raw, unmerged stream truth — use
for scrobbling) and `PlaybackActiveTrackChanged` (fires only on item-level
transitions, not on metadata-only mutations).

| Param | Type     | Description |
| ----- | -------- | ----------- |
| index | `number` | Index of the affected track in the queue. |
| track | `Track`  | The merged track — original queue item with the stream-provided fields applied on top. |

Gated by the `mergeStreamMetadata` flag in [`UpdateOptions`](./objects/update-options.md)
(default `true`). When set to `false` the merge step and this event are
skipped; the raw `AudioCommonMetadataReceived` / `AudioTimedMetadataReceived`
events still fire.

See [`docs/stream-metadata.md`](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/stream-metadata.md) for the full design,
including the platform-specific surfaces (MPNowPlayingInfoCenter on iOS,
Media3 MediaSession on Android) the merged view propagates to automatically.
