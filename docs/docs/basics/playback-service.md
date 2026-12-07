---
sidebar_position: 3
---

# Playback Service

The playback service keeps running even when the app is in the background. It will start when the player is set up and will only stop when the player is destroyed. It is a good idea to put any code in there that needs to be directly tied to the player state. For example, if you want to be able to track what is being played for analytics purposes, the playback service would be the place to do so.

## Remote Events

[Remote events](../api/events.md#media-controls) come from places outside your user interface: the iOS lock screen and Control Center, the Android notification, a Bluetooth headset, Android Auto, CarPlay, or the browser's media controls on web.

You do not have to handle them. When your app has no listener for a command's `Remote*` event, the player carries the command out itself. This covers play, pause, stop, next, previous, seek, and jump forward and backward on iOS, Android and web.

Add a listener when you want to decide what a command does. While a listener for an event is registered, the player only delivers that event and does nothing else. Your listener calls `TrackPlayer.play()`, `TrackPlayer.skipToNext()` or whatever fits. Remove the listener, and the player carries the command out again.

On Android a command can arrive while JS is not running, for example from a headset button after the app was closed. The player holds it and delivers it once the playback service has registered its listeners. If the service registers no listener for that event, the player carries the command out.

Register remote listeners in the playback service rather than in a React component. A component may unmount while the app is in the background, and its listeners go with it. The playback service keeps running in the background.

## Example
```js
import { PlaybackService } from './src/services';

// This needs to go right after you register the main component of your app
// AppRegistry.registerComponent(...)
TrackPlayer.registerPlaybackService(() => PlaybackService);
```

```ts
// src/services/PlaybackService.ts
import { Event } from 'react-native-audio-player';

export const PlaybackService = async function() {

    // Without this listener the player would skip to the next track itself.
    TrackPlayer.addEventListener(Event.RemoteNext, async () => {
        await logSkip();
        await TrackPlayer.skipToNext();
    });

    // ...

};
```

## Async listeners

A listener may be an `async` function, and the `PlayerEventListener<T>` type describes one:

```ts
import { Event, type PlayerEventListener } from 'react-native-audio-player';

const onTrackChanged: PlayerEventListener<Event.PlaybackActiveTrackChanged> =
  async (event) => {
    await reportListen(event.lastTrack, event.lastPosition);
  };

TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, onTrackChanged);
```

If the returned promise rejects, the rejection is caught, so it never shows up as an unhandled promise rejection. In development it is logged as a warning that names the event.

While the promise is pending, the library keeps the app awake for up to 5 seconds. On Android it holds a wake lock, and on iOS it runs a background task. So a listener that awaits something before it calls `play()` still runs with the screen off. Work that takes longer than 5 seconds can be cut short when the app is in the background, so keep background listeners short.

## Custom Media Controls Notification id & name

react-native-audio-player is using media controls.
As a result, it creates a notification channel.
 - More information read here: https://developer.android.com/media/implement/surfaces/mobile

To customize it, put the example below inside your project folder.

## Example
```xml
<!-- YOUR_PROJECT_DIR/android/app/src/main/res/values/strings.xml -->
<resources>
    <!-- rtnp channel id -->
    <string name="rntp_temporary_channel_id">temporary_channel</string>
    <!-- rtnp channel name -->
    <string name="rntp_temporary_channel_name">temporary_channel</string>
    <!-- playback_channel_name used by KotlinAudio in rntp -->
    <string name="playback_channel_name">Music Player</string>
</resources>
```
