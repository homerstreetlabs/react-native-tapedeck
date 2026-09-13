## Commit Message Format

This project utilizes [the Angular Conventional Changelog commit message format](https://github.com/conventional-changelog/conventional-changelog/tree/master/packages/conventional-changelog-angular#commit-message-format).
We use this format to automatically generate our Changelog file.

A commit message consists of a **header**, **body** and **footer**.  The header
has a **type**, **scope** and **subject**:

```
<type>(<scope>): <subject>
<BLANK LINE>
<body>
<BLANK LINE>
<footer>
```

The **header** is mandatory and the **scope** of the header is optional.

### Revert

If the commit reverts a previous commit, it should begin with `revert: `,
followed by the header of the reverted commit. In the body it should say:
`This reverts commit <hash>.`, where the hash is the SHA of the commit being
reverted.

### Type

If the prefix is `feat`, `fix` or `perf`, it will appear in the changelog.
However if there is any [BREAKING CHANGE](#footer), the commit will always
appear in the changelog.

Other prefixes are up to your discretion. Suggested prefixes are `build`, `ci`,
`docs` ,`style`, `refactor`, and `test` for non-changelog related tasks.

Details regarding these types can be found in the official [Angular Contributing
Guidelines](https://github.com/angular/angular/blob/master/CONTRIBUTING.md#type).

### Scope

The scope could be anything specifying place of the commit change. For example
`android`, `ios`, `ts`, `events`, etc...

### Subject

The subject contains succinct description of the change:

* use the imperative, present tense: "change" not "changed" nor "changes"
* don't capitalize first letter
* no dot (.) at the end

### Body

Just as in the **subject**, use the imperative, present tense: "change" not
"changed" nor "changes". The body should include the motivation for the change
and contrast this with previous behavior.

### Footer

The footer should contain any information about **Breaking Changes** and is also
the place to reference GitHub issues that this commit **Closes**.

**Breaking Changes** should start with the word `BREAKING CHANGE:` with a space
or two newlines. The rest of the commit message is then used for this.

A detailed explanation can be found in this [document](#commit-message-format).

## Bridgeless smoke test (A.1.c)

After the typed-events migration in section A.1.c of the implementation plan,
event delivery routes through `DeviceEventEmitter` (the bridgeless-clean
primitive) rather than `NativeEventEmitter`. This unlocks running the
example app under bridgeless React Native, where the legacy bridge wrapper
is absent.

In React Native 0.85+, **bridgeless is enabled implicitly** when the New
Architecture is on. The example app already sets `newArchEnabled=true`
(`example/android/gradle.properties`) and `RCT_NEW_ARCH_ENABLED=1`
(`example/ios/Podfile`), so no extra `bridgelessEnabled` flag is required —
the default boot path is bridgeless.

### Running the smoke test locally

A dedicated entry point is shipped at `example/bridgelessSmoke.tsx` that
boots a single-screen app whose only function is to drive the
typed-events path.

iOS:

```bash
yarn example ios
# Then either temporarily edit example/index.js to import from
# './bridgelessSmoke' instead of './src/App', or invoke Metro with
# `--entry-file bridgelessSmoke.tsx` for a one-shot run.
```

Android:

```bash
yarn example android
# Same entry-point swap as iOS.
```

In the smoke screen, tap **Run smoke test**. The on-screen log should show
seven green check marks covering the sequence:

1. `setupPlayer` resolves
2. queued smoke track
3. `play()` resolves
4. `pause()` resolves
5. `seekTo(5)` resolves
6. `addEventListener` delivered payload (typed)
7. cleanup: subscription removed

### What to watch for

- **No "legacy bridge fallback" warnings** in logcat (`adb logcat | grep -i
  bridge`) or the Xcode console while the test runs. These warnings would
  indicate a code path still requiring the bridge — treat as a failure.
- **No red lines in the on-screen log.** Any exception bubbles up as
  `EXCEPTION: <message>` and signals a bridgeless regression.
- **Third-party deps** in the example app
  (`@gorhom/bottom-sheet`, `react-native-reanimated`,
  `react-native-worklets`, etc.) are mostly bridgeless-clean as of the
  versions pinned in `example/package.json`. If a future bump regresses
  one of them, the smoke screen still works (it doesn't import the
  affected components) but the main app may not boot. Document the failing
  dep + version in the PR rather than working around it upstream.

### CI

The full bridgeless smoke run requires a simulator/emulator and is not
currently part of the GitHub Actions matrix. The library-side unit test
`src/__tests__/typedEvents.test.ts` covers the JS contract (no
`NativeEventEmitter` constructor at module load, ref-count parity,
typed-payload delivery) and runs on every PR via `yarn test`. Adding a
detox / maestro pass for the smoke screen is tracked as a follow-up.

CI runs on GitHub-hosted runners, and each job runs only when the paths
it depends on change. Draft PRs skip CI, so open PRs as drafts while
iterating and mark them ready once the change is verified locally. The
iOS job bills about 10x a Linux job. Run `scripts/ci-minutes.sh` to see
this month's billed minutes.

## Run a device scenario

The example app can run a scripted scenario from `example/src/scenarios`
and send the result to your terminal. First install a Debug build of the
example app on a booted simulator or emulator, and keep Metro running.

1. Start the collector in a second terminal or in the background. It
   serves one scenario, waits for one result, and prints the result as
   JSON.

   ```bash
   node scripts/scenario.mjs --platform ios --name harness-smoke --out result.json
   ```

   Use `--platform android` for the Android emulator. Pass scenario
   parameters with `--params '<json>'`. The collector exits 0 when the
   scenario passed, 1 when it failed, 2 when no result arrives before
   `--timeout` (120 seconds by default), and 3 on bad arguments or when
   its port is busy.

2. Wait until the collector's port accepts connections. The port is 8099
   for iOS and 8098 for Android.

   ```bash
   until nc -z 127.0.0.1 8099; do sleep 1; done
   ```

3. Relaunch the app. At startup the app asks the collector for a scenario
   once, and the collector answers only the first request. Start a new
   collector for each run.

   iOS simulator:

   ```bash
   xcrun simctl terminate booted trackplayer.example; xcrun simctl launch booted trackplayer.example
   ```

   Android emulator:

   ```bash
   adb reverse tcp:8098 tcp:8098 && adb shell am force-stop trackplayer.example && adb shell am start -n trackplayer.example/.MainActivity
   ```

While the scenario runs, the app shows one line of status text, such as
`scenario harness-smoke: passed`. If no collector is running, the app
starts normally.

To add a scenario, add it to a registry file in `example/src/scenarios`.
A scenario calls `setupPlayer` itself.
