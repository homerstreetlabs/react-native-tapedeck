# Progress Sync

Send the current playback position to your backend on a schedule, and
remember where the user left off across hard kills.

## Quick start

```ts
import {
  configureProgressSync,
  getLastKnownPosition,
  flushProgressSync,
} from 'react-native-audio-player';
import { AppState } from 'react-native';

await configureProgressSync({
  endpoint: 'https://api.example.com/listening/progress',
  headers: { Authorization: `Bearer ${authToken}` },
  intervalMs: 30_000, // default
  trackIdField: 'mediaId', // default — see "Track id resolution"
});

// Resume where the user left off, even after a hard kill:
const saved = await getLastKnownPosition('episode-42');
if (saved && saved.positionSec > 0) {
  await TrackPlayer.seekTo(saved.positionSec);
}

// Flush on app background so iOS doesn't suspend us mid-POST:
AppState.addEventListener('change', async (next) => {
  if (next === 'background') await flushProgressSync();
});
```

Pass `null` to `configureProgressSync` to stop the scheduler:

```ts
await configureProgressSync(null);
```

## What the library does

When configured, the library:

1. **Subscribes** to `PlaybackProgressUpdated` and
   `PlaybackActiveTrackChanged`.
2. **Persists** `{trackId → {positionSec, durationSec, updatedAt}}`
   to the native cache on every progress tick. Cheap and survives
   process death.
   - iOS: `NSUserDefaults` under `com.doublesymmetry.trackplayer.progressSync`.
   - Android: `SharedPreferences` (file
     `react_native_audio_player_progress_sync`).
3. **POSTs** the same record to `endpoint` no more than once per
   `intervalMs` while a track is active:
   ```json
   {
     "trackId": "episode-42",
     "positionSec": 124.5,
     "durationSec": 3600,
     "ts": 1717000000000
   }
   ```
   `Content-Type: application/json` is added automatically; everything
   in `config.headers` is merged in.
4. **Retries** failed POSTs with exponential backoff (1 s → 60 s
   cap). The local cache is the source of truth, so a network outage
   doesn't lose progress — the next successful POST carries the
   latest sample.

## Track id resolution

`trackIdField` controls which property the library uses as the stable
`trackId` sent to the server. Resolution order:

1. `track.extras?[trackIdField]` (if it's a string)
2. `track[trackIdField]` (top-level property — for back-compat with
   ad-hoc fields apps already keep on tracks)
3. `track.mediaId`
4. `track.url` (last-resort; not stable across re-uploads)

Default is `'mediaId'`. Set `trackIdField` if you keep your server id
under a different name — e.g. `extras.serverId`.

## Caveats

- The HTTP scheduler runs in JS, so it only POSTs while the JS runtime
  is alive. iOS suspends JS quickly when the app is backgrounded;
  call `flushProgressSync()` from your `AppState` → `'background'`
  handler to force a final POST before suspension.
- The native cache is the source of truth across kills. Server-side
  replay of *every* progress tick that happened offline is **not**
  implemented; the library only guarantees the most recent
  per-track position survives. If you need every tick replayed, run
  your own sync loop on top of the raw progress event.
- The native cache is per-app, not per-user. If multiple users share
  a device, namespace the `trackId` you use (e.g. `${userId}:${mediaId}`).

## API

| | |
|---|---|
| `configureProgressSync(config \| null)` | Start / stop the scheduler. Throws when `config.endpoint` is missing. |
| `getLastKnownPosition(trackId)` | Read the persisted position for `trackId`, or `null` if none. |
| `flushProgressSync()` | Force-flush the latest sample to the endpoint, bypassing the interval throttle. |
| `clearLastKnownPosition(trackId \| null)` | Drop the persisted entry for `trackId`. Pass `null` to clear everything. |
