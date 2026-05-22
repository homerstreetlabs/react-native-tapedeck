# `Track.extras` and `useActiveMediaItem`

Two small additions that make it easier to plumb app-defined state through the player without leaning on the open index signature.

## `Track.extras`

```ts
import TrackPlayer, { type JsonObject, type Track } from 'react-native-audio-player';

const episode: Track = {
  url: 'https://example.com/episode-42.mp3',
  title: 'Episode 42',
  artist: 'My Podcast',
  mediaId: 'episode-42',
  extras: {
    serverId: 'srv-abc-123',
    episodeNumber: 42,
    explicit: false,
    tags: ['news', 'morning'],
  },
};

await TrackPlayer.add([episode]);
```

`extras` is a typed `Record<string, JsonValue>` (string, number, boolean, null, array, or nested object — see `JsonValue` in `src/interfaces/Json.ts`). The values round-trip through the native serialisers (NSDictionary on iOS, Bundle on Android) and come back unchanged from `getActiveTrack()`, `getQueue()`, and the `PlaybackActiveTrackChanged` / `MediaMetadataChanged` event payloads.

### Why a typed field instead of using the index signature

`Track` carries an open `[key: string]: any` for back-compat, but that signature:

- has no autocomplete in IDEs,
- can't catch typos (`track.episodNumber` won't error),
- silently lets you put non-serialisable values (Dates, class instances) on the object that then crash when the native bridge sees them.

`extras` is a typed bucket that documents the intent and keeps the serialisation contract explicit. New code should put app-defined metadata under `extras`.

### Caveats

- Values must be JSON-serialisable. Functions, `undefined`, Dates, Maps, Sets, and class instances will fail to round-trip.
- Don't put anything sensitive in `extras` — the queue is readable by any code that has the `TrackPlayer` import.
- The library doesn't interpret `extras` itself. Two exceptions:
  - **Progress Sync** reads `extras[trackIdField]` first when resolving the `trackId` to send to the server (see [`progress-sync.md`](./progress-sync.md)).
  - The stream-driven-metadata merger does **not** touch `extras` — only the inherent media fields (title / artist / album / artwork / etc.) get merged.

## `useActiveMediaItem`

```tsx
import { useActiveMediaItem } from 'react-native-audio-player';

function NowPlaying() {
  const item = useActiveMediaItem();
  return <Text>{item?.title ?? 'Nothing loaded'}</Text>;
}
```

Functionally identical to the older `useActiveTrack` — same subscription, same return type. The "MediaItem" naming mirrors Android Media3's `MediaItem` and iOS `MPMediaItem`, and is what the `MediaMetadataChanged` event name lines up with. New code should prefer `useActiveMediaItem`; `useActiveTrack` stays as a back-compat alias.

Both hooks re-render on:

- `Event.PlaybackActiveTrackChanged` — track transitions, including skip / setQueue / load.
- `Event.MediaMetadataChanged` — in-place mutations of the active item from the stream-metadata merger or `updateMetadataForTrack(currentIndex, ...)`.

The Track returned by a merge event carries the **union** of the originally-queued fields plus whatever the stream provided. Stream metadata is partial by nature (e.g. an ICY `StreamTitle` update only ships the title), so consecutive renders may surface different fields. Don't assume a stable shape across renders — render defensively.
