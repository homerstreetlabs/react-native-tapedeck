---
sidebar_position: 1
---

# Track

Tracks in the player queue are plain javascript objects as described below.

Only the `url`, `title` and `artist` properties are required for basic playback

| Param          | Type                        | Description  |
| -------------- | --------------------------- | ------------ |
| id             | `string`                    | The track id                |
| url            | `string` or [Resource Object](../objects/resource.md) | The media URL |
| type           | `string`                    | Stream type. One of `dash`, `hls`, `smoothstreaming` or `default` |
| userAgent      | `string`                    | The user agent HTTP header  |
| contentType    | `string`                    | Mime type of the media file |
| duration       | `number`                    | The duration in seconds     |
| title          | `string`                    | The track title             |
| artist         | `string`                    | The track artist            |
| album          | `string`                    | The track album             |
| description    | `string`                    | The track description       |
| genre          | `string`                    | The track genre             |
| date           | `string`                    | The track release date in [RFC 3339](https://www.ietf.org/rfc/rfc3339.txt) |
| rating         | Depends on the [rating type](../constants/rating.md)  | The track rating value |
| artwork        | `string` or [Resource Object](../objects/resource.md) | The artwork url |
| pitchAlgorithm | [Pitch Algorithm](../constants/pitch-algorithm.md) | The pitch algorithm |
| headers        | `object`                    | An object containing all the headers to use in the HTTP request |
| isLiveStream   | `boolean`                   | Used by iOS to present live stream option in control center |
| mediaId        | `string`                    | Stable identifier for the track. Used as the default key for [Progress Sync](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/progress-sync.md) and as a node id in [browse trees](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/integration/android-auto.md). |
| extras         | `JsonObject`                | App-defined JSON-serialisable metadata (server ids, episode numbers, analytics tags). Round-trips through the native serialisers unchanged and is returned from `getActiveTrack()` / `getQueue()` / `MediaMetadataChanged`. See [`docs/media-item-extras.md`](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/media-item-extras.md). |

Note: `Track` is the **queue-item** type. The separate `MediaItem` type
(see `src/interfaces/MediaItem.ts`) is the **browse-tree node** shape
consumed by Android Auto / CarPlay dashboards via
`TrackPlayer.setBrowseTree(...)` — they are distinct types and do not
overlap.
