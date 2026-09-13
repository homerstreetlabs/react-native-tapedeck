# Synchronous state getters

A subset of the API returns synchronously through JSI — no Promise, no JS-thread → main-thread hop. Use them from render paths, gesture handlers, and hot event loops where the round-trip cost of an `await` would be a problem.

## API

| Function | Return type | Notes |
|---|---|---|
| `getPlayWhenReady()` | `boolean` | Reflects the latest `playWhenReady` write through. |
| `getActiveTrackIndex()` | `number \| undefined` | `undefined` when the queue is empty. |
| `getProgress()` | `Progress` | `{ position, duration, buffered }` in seconds. |
| `getQueue()` | `Track[]` | Snapshot — mutating the returned array does NOT mutate the queue. |
| `isPlaying()` | `boolean` | Equivalent to `getPlaybackState().state === State.Playing`. |

All five throw if `setupPlayer()` has not been called yet.

## Example

```ts
import TrackPlayer, { isPlaying } from 'react-native-audio-player';

// Render-path friendly — no await, no Promise tick.
function PlayButton() {
  const playing = isPlaying();
  return <Button title={playing ? 'Pause' : 'Play'} onPress={…} />;
}

// Gesture-handler hot path.
onPan(({ deltaX }) => {
  const { duration } = getProgress();
  const next = clamp(0, duration, currentPosition + deltaX);
  TrackPlayer.seekTo(next);
});
```

## Why this is fine to call frequently

Each platform answers from in-memory state:

- **iOS** reads `QueuedAudioPlayer` Swift properties (`player.currentTime`, `player.duration`, `player.bufferedPosition`, `player.items`, `player.playerState`, `player.playWhenReady`, `player.currentIndex`). Each getter reads with `dispatch_sync` on TrackPlayer's serial method queue, which also runs every other TrackPlayer call. A getter therefore returns after every call JS already made, so a sync `getQueue()` right after `setQueue()` sees the new queue, with or without `await`. While TrackPlayer calls are still queued, the JS thread waits for them to finish.
- **Android** maintains `@Volatile` mirrors on `MusicModule` that are updated by the existing kotlin-audio event flows (`playWhenReadyChange`, `audioItemTransition`, `stateChange`) plus a 250 ms main-thread position tick while the service is bound. Write paths that mutate the queue (`add` / `remove` / `move` / `setQueue` / `reset` / `load` / `removeUpcomingTracks`) write-through the queue mirror so a sync `getQueue()` immediately after the mutation sees the new state.
- **Web** reads straight off the `HTMLMediaElement` properties.

The Android staleness window for `getProgress()` is bounded at ≤ 250 ms. Every other getter is updated synchronously on the relevant event, so the worst case is one main-thread → flow-collector hop (typically <1 ms).

## Migration from earlier versions

In the upstream alpha these three were `Promise`-returning:

```ts
// Before
const progress = await TrackPlayer.getProgress();
const queue = await TrackPlayer.getQueue();

// After
const progress = TrackPlayer.getProgress();
const queue = TrackPlayer.getQueue();
```

The TS types will catch any forgotten `await` at compile time (`await` on a non-Promise is a no-op but TS still flags the obviously-wrong patterns). `isPlaying()` is new — no migration needed.

The `useProgress` hook was already polling internally and is unchanged from the consumer side; it just got cheaper.
