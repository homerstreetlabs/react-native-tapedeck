# Stream-driven metadata merge

ICY radio streams ship a `StreamTitle` tag with each song; ID3 podcasts embed updated titles per chapter; AVFoundation / Media3 also expose a "common metadata" payload extracted from the container. The library now folds those updates into the active queue item in place — so the lock screen, Control Center, notification, CarPlay, Android Auto, and `useActiveMediaItem` all show the live title with no app-level glue.

## Default behaviour

Enabled by default. On every metadata event, the library:

1. Maps the incoming payload onto Track keys (`title`, `artist`, `album`, `genre`, `description`, `date`, `artwork`) — only fields the stream actually provided, so a partial update doesn't wipe an existing field.
2. Mutates the active queue item in place via the same path `updateMetadataForTrack(currentIndex, …)` uses.
3. Pushes the merged view to MPNowPlayingInfoCenter (iOS) / Media3 MediaSession (Android — drives lock screen, notification, Android Auto).
4. Emits `Event.MediaMetadataChanged` with `{ index, track }`.

If you're using `useActiveMediaItem` / `useActiveTrack`, you don't have to do anything — both hooks subscribe to `MediaMetadataChanged` and re-render automatically.

## The `MediaMetadataChanged` event

Fired when the **effective** view of the active item changes — either from the merger above, or because your app called `updateMetadataForTrack(currentIndex, ...)`. Distinct from:

- `MetadataCommonReceived` / `MetadataTimedReceived` / `MetadataChapterReceived` — *raw* stream truth, useful for scrobbling and analytics where you want the unmodified payload.
- `PlaybackActiveTrackChanged` — fires only on track-level transitions, not on in-place metadata mutations.

Use `MediaMetadataChanged` when you need the merged view (e.g. driving your own now-playing UI from the same source the lock screen sees). Use `MetadataCommonReceived` when you need the raw stream payload (e.g. Last.fm scrobbling — you want the broadcaster's exact title string, not the merged one).

```ts
import TrackPlayer, { Event } from 'react-native-audio-player';

TrackPlayer.addEventListener(Event.MediaMetadataChanged, ({ index, track }) => {
  console.log(`Active item ${index} is now: ${track.title} — ${track.artist}`);
});

// Scrobble raw stream titles:
TrackPlayer.addEventListener(Event.MetadataCommonReceived, ({ metadata }) => {
  scrobble({ title: metadata.title, artist: metadata.artist });
});
```

## Opting out

Pass `mergeStreamMetadata: false` to `updateOptions`:

```ts
await TrackPlayer.updateOptions({
  capabilities: [Capability.Play, Capability.Pause, …],
  mergeStreamMetadata: false,
});
```

When disabled:

- `MetadataCommonReceived` / `MetadataTimedReceived` / `MetadataChapterReceived` still fire.
- The active item is **not** mutated.
- The system UI surfaces are **not** refreshed.
- `MediaMetadataChanged` does not fire.

Apps that want to do their own merging or carry their own state should opt out; everyone else should leave the default on.

## Caveats

- The merger only writes the inherent media fields (title / artist / album / genre / description / date / artwork). It does not touch `Track.extras`, `headers`, `userAgent`, `pitchAlgorithm`, or other app-defined fields.
- `MediaMetadataChanged` does **not** fire on the initial track load — that's `PlaybackActiveTrackChanged`. Subscribe to both if you want a single "any item-state change" handler.
- The merger requires `setupPlayer()` to have completed; metadata events that arrive earlier are dropped by the native player itself.
