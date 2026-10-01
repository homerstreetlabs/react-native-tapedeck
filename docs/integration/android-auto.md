# Android Auto integration

This page covers the **D1a foundation** for Android Auto in
`react-native-audio-player`. Polish (distraction-guideline compliance,
custom actions, error states) and Google Auto **certification** are
intentionally out of scope here — see the per-feature notes at the bottom.

> The **same browse-tree API** (`TrackPlayer.setBrowseTree(rootId, resolver)`
> and `TrackPlayer.clearBrowseTree()`) drives both Android Auto and CarPlay.
> For the iOS / CarPlay side of the foundation see
> [`carplay.md`](./carplay.md).

## What this PR ships

- A `MediaBrowserServiceCompat` named
  `com.anojht.audioplayer.auto.RNAudioPlayerBrowserService`
  registered with the
  `android.media.browse.MediaBrowserService` intent filter.
- A JS-side browse-tree API:
  - `TrackPlayer.setBrowseTree(rootId, resolver)`
  - `TrackPlayer.clearBrowseTree()`
  - The internal `BrowseChildrenRequested` event + `provideBrowseChildren`
    method that implement the resolver IPC.
- An `automotive_app_desc` XML resource declaring the library as a media
  app.
- Linkage between the new browser service and the existing
  `MediaSession` in `MusicService`, so playback transport controls from
  Android Auto land on the same player your app already uses.

## Host-app integration steps

The library ships its own `<service>` and `<meta-data>` entries via
manifest-merging, so for the common case you only need to:

1. Add `react-native-audio-player` to your app as usual.
2. Set up your browse tree as soon as the player is initialized:

   ```ts
   import TrackPlayer from 'react-native-audio-player';

   await TrackPlayer.setupPlayer();
   await TrackPlayer.setBrowseTree('root', async (parentId) => {
     if (parentId === 'root') {
       return [
         { id: 'cat-news',  title: 'News',     playable: false, browsable: true  },
         { id: 'cat-music', title: 'Music',    playable: false, browsable: true  },
       ];
     }
     if (parentId === 'cat-news') {
       return [
         { id: 'ep-1', title: 'Daily Briefing', playable: true, browsable: false },
       ];
     }
     return [];
   });
   ```

3. Register a listener for `RemotePlayId` (already supported) to start
   playback when the user taps a playable item:

   ```ts
   TrackPlayer.addEventListener(Event.RemotePlayId, ({ id }) => {
     // Resolve `id` to a Track and call TrackPlayer.load(...) etc.
   });
   ```

If your host app has a stripped-down manifest or you don't want manifest
merging to inject the media app metadata, you can declare the
`<service>` and `<meta-data>` entries yourself:

```xml
<service
    android:name="com.anojht.audioplayer.auto.RNAudioPlayerBrowserService"
    android:exported="true">
  <intent-filter>
    <action android:name="android.media.browse.MediaBrowserService" />
  </intent-filter>
</service>

<meta-data
    android:name="com.google.android.gms.car.application"
    android:resource="@xml/automotive_app_desc" />
```

…and add `res/xml/automotive_app_desc.xml`:

```xml
<automotiveApp>
  <uses name="media" />
</automotiveApp>
```

## Testing with the Android Auto Desktop Head Unit (DHU)

Android Auto can be exercised on a developer machine using the Desktop
Head Unit emulator that ships with Android Studio. The official setup
guide is at
<https://developer.android.com/training/cars/testing/dhu>.

Quick sketch:

1. Install the Android Auto app on a connected device, enable developer
   settings (tap "Version" 10 times in the AA app), and turn on
   "Unknown sources".
2. Launch DHU on the desktop and pair via ADB.
3. Run the example app on the device, then look for it in the Android
   Auto launcher in DHU.
4. Browsing should call your resolver and surface the items. Tapping
   playable items will fire `RemotePlayId` in your JS handler.

## Caching

The browser service caches resolved children for ~30 seconds keyed by
parent id. This keeps dashboard scrolling snappy without round-tripping
the JS bridge on every gesture. The TTL is a constant. Calling
`setBrowseTree` again (with the same or a new root id) clears the cache
and tells Android Auto that the lists it loaded changed, so it asks again.

## Persistence, cold starts and timeouts

Android Auto can bind the browser service after the system killed your
app's process, before any JS runs. To keep the app browsable then:

- `setBrowseTree(rootId, …)` persists `rootId` in SharedPreferences.
  `onGetRoot` falls back to it while no tree is registered in the current
  process. `clearBrowseTree()` deletes it.
- Every answer your resolver returns is also written to a bounded snapshot
  (at most 64 parent ids, 200 items each, ~512 KB) in the app's cache
  directory. Search results are not stored. A new root id or
  `clearBrowseTree()` discards the snapshot. Only the wire fields are
  stored (`id`, `title`, `subtitle`, `iconUrl`, `playable`, `browsable`).
- While JS has not registered its tree in the current process, lists are
  answered from the snapshot immediately. When JS calls `setBrowseTree`,
  requests that were still waiting are sent to the new resolver and
  Android Auto is told to reload the lists it showed.
- Every request to JS times out after 10 seconds, the same as search. The
  request is then answered with the snapshot for that parent id, or an
  empty list. If the resolver answers later, the answer is not lost: it
  refreshes the cache and snapshot, and Android Auto is told to reload
  that list.

`TrackPlayer.getBrowseTreeInfo()` resolves `{ hasPersistedTree, rootId? }`
with the persisted root id, for example to decide at startup whether the
car is still being served an old tree.

Browse events reach JS only after `setupPlayer()` has run, because that
is where the library starts listening for native events. Call
`setupPlayer()` before `setBrowseTree()`.

## Starting JS on a cold start (opt-in)

Persistence keeps the app browsable after a process kill, but the lists
stay at the last snapshot until JS runs. To let Android Auto start your
JS, add this to the `<application>` element of your app's
`AndroidManifest.xml`:

```xml
<meta-data
    android:name="com.anojht.audioplayer.AUTO_START_JS"
    android:value="true" />
```

Expo apps set `{ "androidAuto": { "autoStartJs": true } }` in the config
plugin options instead (see `docs/expo-config-plugin.md`). The default is
off.

With the flag on, when a browser client other than your app asks for the
root and no browse tree is registered in the process, the browser service
binds the playback service (`MusicService`) and starts the headless task
you registered with `registerPlaybackService`. Binding works from the
background and never starts a foreground service, so the Android 12+
restrictions on starting foreground services from the background do not
apply. The task runs at most once per JS runtime. Your playback service
(or code it imports) should call `setupPlayer()` and then
`setBrowseTree()`:

```ts
// service.ts, registered with TrackPlayer.registerPlaybackService
export async function PlaybackService() {
  await ensurePlayerSetUp(); // your idempotent setupPlayer() wrapper
  await TrackPlayer.setBrowseTree('root', resolveBrowse);
  // ...remote event listeners
}
```

Until JS registers the tree, Android Auto is served the snapshot; once it
does, waiting requests go to your resolver and Android Auto reloads the
lists it shows. This path cannot be exercised in CI; verify it on a
device or the DHU by killing the backgrounded app process (for example
`adb shell am kill <package>`) and then browsing it in Android Auto.

## Refreshing when the car connects

`Event.BrowseRefreshRequested` fires when a media browser client such as
Android Auto asks the browser service for its root. The payload is
`{ platform: 'android', package }`, where `package` is the client
(`com.google.android.projection.gearhead` for Android Auto). Repeated
connections from one package within 2 seconds produce one event.
Refresh your content and call `setBrowseTree` again:

```ts
TrackPlayer.addEventListener(Event.BrowseRefreshRequested, async () => {
  await refreshLibrary();
  await TrackPlayer.setBrowseTree('root', resolveBrowse);
});
```

The library's manifest declares the `android.media.browse.MediaBrowserService`
action on both `RNAudioPlayerBrowserService` and the playback service
`MusicService`. Browse requests, persistence and this event are handled by
`RNAudioPlayerBrowserService` only.

## Voice search

The `onSearch` hook accepts the request and forwards the query to JS via
the existing `RemotePlaySearch` event. Voice search will be hardened in
D1b (structured query extras, no-results UX, deeper integration).

## What's out of scope here

- **Distraction-guideline compliance** (browse-depth limits, denying
  free-form text input while moving). D1b.
- **Custom actions** (skip 30s, etc.) on the now-playing surface. D1b.
- **Google Auto certification.** Distribution-gating; the consumer app
  team handles their own certification per Google's process. The fork
  intentionally takes no position on certification.
