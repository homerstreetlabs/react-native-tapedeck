# CarPlay integration

This page covers the **D2a foundation** plus the **D2b polish layer**
(`CPNowPlayingTemplate` integration and `CPSearchTemplate`) for CarPlay
in `react-native-audio-player`. Custom `CPListSection` headers in the
browse list remain deferred. The CarPlay audio entitlement is **not**
distributed by this library — consumer apps apply for it from Apple per
their own developer account.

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
  TrackPlayer.setCarPlayTabs(tabs: {
    id: string;
    title: string;
    iconAsset?: string;
    searchTemplate?: boolean; // D2b — adds a per-tab CPSearchTemplate
  }[]): Promise<void>
  ```

  Pass a non-empty array to render a `CPTabBarTemplate` at the CarPlay
  root; pass `[]` (or never call this) to fall back to the single
  top-level `CPListTemplate`. On Android the JS wrapper rejects with a
  clear error so apps can branch with one try/catch.

- Tap-on-playable in CarPlay re-emits as the existing `RemotePlayId`
  event — the same hook Android Auto uses — so a single listener in
  the consumer app handles both surfaces.

- **D2b — `CPNowPlayingTemplate`.** When playback begins (from any
  surface: `TrackPlayer.play()`, the CarPlay tap-to-play hand-off, or
  `setPlayWhenReady(true)`), the scene delegate pushes
  `CPNowPlayingTemplate.sharedTemplate` onto the interface controller
  stack. The template binds to `MPNowPlayingInfoCenter` automatically,
  so the standard playback metadata you already publish via
  `updateNowPlayingMetadata(...)` is what CarPlay renders. Play/pause /
  skip / scrub buttons route through the existing
  `MPRemoteCommandCenter` registrations — no extra wiring required.

- **D2b — `CPSearchTemplate`.** When a tab descriptor sets
  `searchTemplate: true`, the scene delegate adds a "Search" nav-bar
  button to that tab's list. Tapping it pushes a `CPSearchTemplate`
  whose typed queries are routed through the existing
  `BrowseChildrenRequested` event with a synthetic
  `parentId = "search:<query>"`. Your `setBrowseTree` resolver decides
  what counts as a match — the same code path also serves Android
  Auto's voice/search hand-off (D1b).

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
  // D2b: dashboard search (CarPlay and Android Auto share this shape).
  if (parentId.startsWith('search:')) {
    const query = parentId.slice('search:'.length);
    return await runSearch(query); // returns BrowseNode[]
  }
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

// Optional: surface top-level categories as CarPlay tabs. Opt into a
// per-tab CPSearchTemplate by setting `searchTemplate: true` (D2b).
if (Platform.OS === 'ios') {
  await TrackPlayer.setCarPlayTabs([
    { id: 'cat-news',  title: 'News' },
    { id: 'cat-music', title: 'Music', searchTemplate: true },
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

## Persistence, cold launches and timeouts

CarPlay can launch the app without its phone UI, and JS may start late or
not at all. To keep the dashboard usable:

- `setBrowseTree(rootId, …)` and `setCarPlayTabs(tabs)` persist the root
  id and tabs in `NSUserDefaults` (keys prefixed
  `com.anojht.audioplayer.carplay.`). They are restored when the CarPlay
  bridge is first used, so the root template is built before JS runs.
  `clearBrowseTree()` deletes them.
- Every answer your resolver returns (except search results) is stored in
  a bounded JSON snapshot (at most 64 parent ids, 200 items each,
  ~512 KB) in the app's Caches directory. A new root id or
  `clearBrowseTree()` discards it. The snapshot holds the wire nodes,
  including `extras`, so tapping a snapshot item still delivers
  `RemotePlayId` with its extras.
- While JS is not running, or has not called `setBrowseTree` in this
  launch, lists are answered from the snapshot (or empty) immediately.
- Otherwise each request waits up to 10 seconds for the resolver, the same
  as on Android, then falls back to the snapshot or an empty list. An answer
  that arrives after that still refreshes the snapshot and updates the
  lists on screen. A search result that arrives late is dropped.

`TrackPlayer.getBrowseTreeInfo()` resolves `{ hasPersistedTree, rootId?, publishCount? }`
with the persisted root id, for example to decide at startup whether the
car is still being served an old tree.

## Starting JS when CarPlay launches the app (opt-in)

When CarPlay launches an app that is not running, UIKit connects the
CarPlay scene only. The phone's window scene connects later, when the
driver opens the app on the phone. An app that starts React Native from
its window scene delegate, as the Expo SDK 58 template does, therefore
runs no JS on such a launch. The lists stay at the last snapshot, or
empty, and tapping an item plays nothing.

To start JS on that launch, the scene delegate calls
`audioPlayerStartJavaScriptForCarPlay` on the app delegate when CarPlay
connects and the library's native module does not exist yet. Implement it
to start React Native in a window that has no scene, and make the window
scene delegate show that window instead of starting React Native again.

Expo apps set `{ "carPlay": { "autoStartJs": true } }` in the config
plugin options, which generates both pieces (see
`docs/expo-config-plugin.md`). The default is off.

React Native starts the same way as on a phone launch, so the root
component mounts while the app has no visible window. Register the
playback service at module scope, as usual, and have it call
`setBrowseTree()`. Call `setupPlayer()` before playing from a
`RemotePlayId` handler rather than relying on a screen to have done it.

Apps that start React Native in
`application:didFinishLaunchingWithOptions:` already run JS on a CarPlay
launch and do not need this.

## Updating content while CarPlay is connected

Call `setBrowseTree` (or `setCarPlayTabs`) again to publish new content.
When the root id is unchanged and the root stays a single list (or stays a
tab bar), the scene delegate does not rebuild the root template, so the
driver keeps their place:

- The root list, every tab, and every list pushed on the stack ask your
  resolver again and update in place (`CPListTemplate updateSections:`).
- A changed tab set is applied with `CPTabBarTemplate updateTemplates:`,
  reusing the list of every tab id that is still present.
- A pushed list is popped back to the list it was opened from only when
  its node is missing from that list's new children or its title changed.

A different root id, or switching between a single list and tabs, still
rebuilds the root template and returns to the top. Lists opened from
search results are refreshed but never popped by an update.

## Telling the driver why a list is empty

A resolver can return a `BrowseMessage` in place of children. CarPlay shows its title and subtitle in the middle of the list.

```ts
await TrackPlayer.setBrowseTree('root', async (parentId) => {
  if (!isSignedIn()) {
    return { kind: 'empty', title: 'Sign in on your iPhone' };
  }
  try {
    return await loadChildren(parentId);
  } catch {
    return { kind: 'unavailable', title: "Couldn't load" };
  }
});
```

| Answer | Rows already on screen | Lists opened from them | Next launch, before JS answers |
| --- | --- | --- | --- |
| `{ kind: 'empty', ... }` | Removed, message shown | Closed | Message |
| `{ kind: 'unavailable', ... }` | Kept. A list with no rows shows the rows of the last good answer, or the message when there is none | Kept | Rows of the last good answer |
| `[]` | Kept | Kept | Rows of the last good answer |

To replace a message with content, publish the tree again with the same root id, for example when the user signs in. See the next section.

Android Auto has no per-list message. There both kinds behave like `[]`.

## Refreshing when CarPlay connects

`Event.BrowseRefreshRequested` fires with `{ platform: 'ios' }` once per
CarPlay connection (`templateApplicationScene:didConnectInterfaceController:`),
if JS is running. Refresh your content and call `setBrowseTree` again with the same root id
to update the lists in place:

```ts
TrackPlayer.addEventListener(Event.BrowseRefreshRequested, async () => {
  await refreshLibrary();
  await TrackPlayer.setBrowseTree('root', resolveBrowse);
});
```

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

## Manual test plan (D2b)

The CarPlay simulator is the QA gate — these flows cannot be exercised
from CI. Run through them on every D2-area change:

1. **Now Playing surfaces on JS-initiated playback.** With the
   simulator open and a tab visible, call `TrackPlayer.play()` from a
   JS console / dev-menu button. Verify `CPNowPlayingTemplate` is
   pushed on top of the tab list and shows the active track's title /
   artwork (sourced from `MPNowPlayingInfoCenter`).
2. **Now Playing surfaces on CarPlay tap-to-play.** From a tab,
   navigate to a playable list item and tap it. Verify the play intent
   reaches the consumer's `RemotePlayId` handler and the Now Playing
   template is pushed automatically.
3. **Now Playing buttons.** From the Now Playing screen tap
   play/pause, next, previous, and the scrubber. Verify each routes
   through the existing `MPRemoteCommandCenter` registrations: the
   consumer's `RemotePlay` / `RemoteNext` / etc listeners fire, or the
   player carries the command out when there is no listener for it,
   and playback state updates.
4. **CPSearchTemplate.** Configure a tab with `searchTemplate: true`.
   Tap the tab, then tap the "Search" nav-bar button. Type a query
   and verify the keyboard-induced character stream surfaces in the
   resolver as `parentId = "search:<typed-string>"`. The returned
   children should render in the search results list.
5. **Tap a search result.** Verify the tap fires the same
   `RemotePlayId` event as a normal browse-tap and the Now Playing
   template is pushed.

## What's out of scope here

- **`CPListSection` grouping.** Deferred — `BrowseNode` does not yet
  carry a `section` discriminator. Today every list renders as a single
  unnamed section. Add a `section?: string` field on `BrowseNode` and
  group by it in the scene delegate when this is needed; the wire
  shape already allows extra keys.
- **Voice control (`Siri Intents`).** Deferred.
- **Entitlement application:** consumer-app responsibility, not this
  library's. Apply at the URL above.
- **Real-device testing:** requires the entitlement.
