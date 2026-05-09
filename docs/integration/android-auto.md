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
  `com.doublesymmetry.trackplayer.auto.RNAudioPlayerBrowserService`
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
    android:name="com.doublesymmetry.trackplayer.auto.RNAudioPlayerBrowserService"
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
the JS bridge on every gesture. The TTL is currently a constant; a
future PR (D1b) can expose this as a `setBrowseTree` option if needed.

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
