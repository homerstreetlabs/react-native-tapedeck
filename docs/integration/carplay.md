# CarPlay integration

This page covers the **D2a foundation** for CarPlay in
`react-native-audio-player`. Polish (search, custom sections, voice
control) lives in a future PR (D2b). The CarPlay audio entitlement is
**not** distributed by this library — consumer apps apply for it from
Apple per their own developer account.

> The same browse-tree API (`TrackPlayer.setBrowseTree(rootId, resolver)`)
> drives both CarPlay and Android Auto. See
> [`android-auto.md`](./android-auto.md) for the Android side.

## What this PR ships

- An iOS `RNAudioPlayerCarPlaySceneDelegate` conforming to
  `CPTemplateApplicationSceneDelegate`. Lives in
  `ios/Components/CarPlay/`.
- A process-wide `RNAudioPlayerCarPlayBridge` singleton that brokers
  state and dispatch between the always-resident `TrackPlayer`
  TurboModule and the per-scene CarPlay scene delegate.
- The iOS implementation of the existing cross-platform browse-tree
  API: `setBrowseTree(rootId, resolver)`, `clearBrowseTree()`, and the
  internal `provideBrowseChildren(requestId, children)` IPC method now
  drive CarPlay templates.
- A new iOS-only public API:

  ```ts
  TrackPlayer.setCarPlayTabs(tabs: { id: string; title: string; iconAsset?: string }[]): Promise<void>
  ```

  Pass a non-empty array to render a `CPTabBarTemplate` at the CarPlay
  root; pass `[]` (or never call this) to fall back to the single
  top-level `CPListTemplate`. On Android the JS wrapper rejects with a
  clear error so apps can branch with one try/catch.

- Tap-on-playable in CarPlay re-emits as the existing `RemotePlayId`
  event — the same hook Android Auto uses — so a single listener in
  the consumer app handles both surfaces.

## Host-app integration

### 1. Info.plist scene config

CarPlay scenes are surfaced to UIKit via the `UIApplicationSceneManifest`.
Add the following to your app's `Info.plist`:

```xml
<key>UIApplicationSceneManifest</key>
<dict>
  <key>UIApplicationSupportsMultipleScenes</key>
  <true/>
  <key>UISceneConfigurations</key>
  <dict>
    <key>CPTemplateApplicationSceneSessionRoleApplication</key>
    <array>
      <dict>
        <key>UISceneClassName</key>
        <string>CPTemplateApplicationScene</string>
        <key>UISceneConfigurationName</key>
        <string>RNAudioPlayerCarPlayScene</string>
        <key>UISceneDelegateClassName</key>
        <string>RNAudioPlayerCarPlaySceneDelegate</string>
      </dict>
    </array>
  </dict>
</dict>
```

The example app's `Info.plist` already includes this snippet, so the
CarPlay simulator demo works out of the box.

### 2. Wire the browse tree from JS

```ts
import TrackPlayer from 'react-native-audio-player';

await TrackPlayer.setupPlayer();

await TrackPlayer.setBrowseTree('root', async (parentId) => {
  if (parentId === 'root') {
    return [
      { id: 'cat-news',  title: 'News',  playable: false, browsable: true },
      { id: 'cat-music', title: 'Music', playable: false, browsable: true },
    ];
  }
  if (parentId === 'cat-news') {
    return [
      { id: 'ep-1', title: 'Daily Briefing', playable: true, browsable: false },
    ];
  }
  return [];
});

// Optional: surface top-level categories as CarPlay tabs.
if (Platform.OS === 'ios') {
  await TrackPlayer.setCarPlayTabs([
    { id: 'cat-news',  title: 'News' },
    { id: 'cat-music', title: 'Music' },
  ]);
}
```

### 3. Handle play taps

```ts
import { Event } from 'react-native-audio-player';

TrackPlayer.addEventListener(Event.RemotePlayId, ({ id }) => {
  // Resolve `id` to a Track and call TrackPlayer.load(...) etc.
});
```

This is the **same listener** Android Auto's tap-to-play uses, so one
handler covers both head units.

## CarPlay simulator setup

The CarPlay simulator ships with Xcode. To enable it:

1. Open your iOS app on the iPhone simulator.
2. From the iPhone Simulator menu bar: **I/O → External Displays → CarPlay**.
3. A CarPlay display opens in a new simulator window. Your app should
   appear in the dashboard's audio category list.

Apple's reference documentation: <https://developer.apple.com/documentation/carplay>.

## Audio entitlement (consumer-app responsibility)

Real CarPlay devices only attach to your app when the build is signed
with the **CarPlay audio entitlement**
(`com.apple.developer.carplay-audio`). This entitlement is **not**
auto-granted — Apple reviews each app individually and approves
per-developer-account on a case-by-case basis.

> **Apply at <https://developer.apple.com/contact/carplay/>** before
> shipping CarPlay to your users. The form asks for your bundle id and
> a brief description of how your app uses CarPlay.

Until the entitlement is granted, you can still develop and demo the
flow in the **CarPlay simulator** (above) — the simulator does not
require the entitlement.

### Non-entitled builds are safe

The library code path is guarded against missing entitlement:

- `setBrowseTree`, `clearBrowseTree`, `setCarPlayTabs`, and
  `provideBrowseChildren` resolve normally — they just store data the
  scene delegate would consume on connection.
- The `RNAudioPlayerCarPlaySceneDelegate` is only ever instantiated by
  UIKit when CarPlay actually connects, which only ever happens on
  builds with the entitlement.
- `CarPlay.framework` is weak-linked from the Pod; non-entitled hosts
  link cleanly without ever touching the framework at runtime.

## What's out of scope here

- **D2b polish:** sections, search, voice control (`Siri Intents`),
  per-tab now-playing customisation, inline now-playing artwork
  refresh, error/empty states.
- **Entitlement application:** consumer-app responsibility, not this
  library's. Apply at the URL above.
- **Real-device testing:** requires the entitlement.
