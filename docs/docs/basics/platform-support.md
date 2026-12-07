---
sidebar_position: 5
---

# Platform Support

## Audio Sources

| Feature | Android | iOS | Web |
| ------- | :-----: | :-: | :-----: |
| App bundle¹ | ✅ | ✅ | ✅ |
| Network | ✅ | ✅ | ✅ |
| File System² | ✅ | ✅ | ❌ |

¹: Use `require` or `import`

²: Prefix the file path with `file:///`

## Stream Types

| Feature | Android | iOS | Web |
| ------- | :-----: | :-: | :-----: |
| Regular Streams | ✅ | ✅ | ✅ |
| DASH | ✅ | ❌ | ✅ |
| HLS | ✅ | ✅ | ✅ |
| SmoothStreaming | ✅ | ❌ | ❌ |

## Casting

| Feature | Android | iOS | Web |
| ------- | :-----: | :-: | :-----: |
| Google Cast¹ | ✅ | ✅ | ❌ |
| Miracast/DLNA | ❌ | ❌ | ❌ |
| AirPlay | ❌ | ✅ | ❌ |

¹: Opt-in. On Android, enable `androidCast` in the Expo config plugin. On iOS, add the `Cast` subspec of the pod.

## Miscellaneous

| Feature | Android | iOS | Web |
| ------- | :-----: | :-: | :-----: |
| Media Controls¹ | ✅ | ✅ | ✅ |
| Caching | ✅ | ✅ | ❌ |
| Background Mode² | ✅ | ✅ | ❌ |

¹: On web, the browser's media controls and media keys can play, pause, stop, skip to the next or previous track, seek, and jump forward or backward. The browser shows no track title or artwork.

²: Read more in [Background Mode](./background-mode.md)

## Functions

| Function | Android | iOS | Web |
| ------- | :-----: | :-: | :-----: |
| `setupPlayer` | ✅ | ✅ | ✅ |
| `updateOptions` | ✅ | ✅ | ✅ |
| `registerPlaybackService` | ✅ | ✅ | ✅ |
| `addEventListener` | ✅ | ✅ | ✅ |
| `play` | ✅ | ✅ | ✅ |
| `pause` | ✅ | ✅ | ✅ |
| `reset` | ✅ | ✅ | ✅ |
| `setVolume` | ✅ | ✅ | ✅ |
| `getVolume` | ✅ | ✅ | ✅ |
| `setRate` | ✅ | ✅ | ✅ |
| `getRate` | ✅ | ✅ | ✅ |
| `seekTo` | ✅ | ✅ | ✅ |
| `getQueue` | ✅ | ✅ | ✅ |
| `getActiveTrackIndex` | ✅ | ✅ | ✅ |
| `getActiveTrack` | ✅ | ✅ | ✅ |
| `getTrack` | ✅ | ✅ | ✅ |
| `add` | ✅ | ✅ | ✅ |
| `remove` | ✅ | ✅ | ✅ |
| `skip` | ✅ | ✅ | ✅ |
| `skipToPrevious` | ✅ | ✅ | ✅ |
| `skipToNext` | ✅ | ✅ | ✅ |
| `removeUpcomingTracks` | ✅ | ✅ | ✅ |
| `getAudioRoute`, `getAudioRouteAsync` | ✅ | ✅ | ✅¹ |
| `configureAudioCache`, `prefetch`, `evictFromCache`, `clearCache`, `getCacheStats` | ✅ | ✅ | ✅² |
| `setBrowseTree`, `clearBrowseTree`, `getBrowseTreeInfo` | ✅ | ✅ | ✅³ |

¹: Web reports no audio devices: `getAudioRoute()` returns `[]`.

²: Web has no audio cache. `prefetch()` rejects with `prefetch_failed`, `getCacheStats()` reports an empty cache, and the other calls do nothing.

³: Web has no car screen. The calls do nothing, and `getBrowseTreeInfo()` resolves `{ hasPersistedTree: false }`.

## Events

| Event | Android | iOS | Web |
| ------- | :-----: | :-: | :-----: |
| `remote-play` | ✅ | ✅ | ✅ |
| `remote-play-id`¹ | ✅ | ✅ | ❌ |
| `remote-play-search` | ✅ | ❌ | ❌ |
| `remote-pause` | ✅ | ✅ | ✅ |
| `remote-play-pause` | ✅ | ❌ | ❌ |
| `remote-stop` | ✅ | ✅ | ✅ |
| `remote-skip` | ✅ | ❌ | ❌ |
| `remote-next` | ✅ | ✅ | ✅ |
| `remote-previous` | ✅ | ✅ | ✅ |
| `remote-seek` | ✅ | ✅ | ✅ |
| `remote-set-rating` | ✅ | ❌ | ❌ |
| `remote-jump-forward` | ✅ | ✅ | ✅ |
| `remote-jump-backward` | ✅ | ✅ | ✅ |
| `remote-like`, `remote-dislike`, `remote-bookmark` | ❌ | ✅ | ❌ |
| `remote-duck` | ✅ | ✅ | ❌ |
| `playback-state` | ✅ | ✅ | ✅ |
| `playback-active-track-changed` | ✅ | ✅ | ✅ |
| `playback-play-when-ready-changed` | ✅ | ✅ | ✅ |
| `playback-progress-updated` | ✅ | ✅ | ✅ |
| `playback-queue-ended` | ✅ | ✅ | ✅ |
| `playback-error` | ✅ | ✅ | ✅ |
| `metadata-common-received` | ✅ | ✅ | ❌ |
| `metadata-timed-received` | ✅ | ✅ | ❌ |
| `metadata-chapter-received` | ❌ | ✅ | ❌ |

¹: Sent when a playable browse item is tapped in Android Auto or CarPlay.

A remote command that the app has no listener for is carried out by the player. See [Remote Events](./playback-service.md#remote-events).
