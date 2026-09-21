# AndroidOptions

Options available for the android player. All options are optional.

| Param | Type  | Default | Description |
|-------|-------|---------|-------------|
| `appKilledPlaybackBehavior` | [`AppKilledPlaybackBehavior`](../constants/app-killed-playback-behavior.md) | [`ContinuePlayback`](../constants/app-killed-playback-behavior.md#continueplayback-default) | Define how the audio playback should behave after removing the app from recents (killing it). |
| `alwaysPauseOnInterruption` | `boolean` | `false` | Whether the `remote-duck` event will be triggered on every interruption |
| `stopForegroundGracePeriod` | `number` | `600` | Time in seconds that the service stays in the foreground after playback pauses, stops, fails, or ends. If playback resumes within this period, the service stays in the foreground. After it, the notification becomes dismissible and the system can stop the service. Larger values are clamped to `600`, and `0` leaves the foreground as soon as playback pauses. Fractions are truncated to whole seconds. The value stays in effect when a later `updateOptions` call omits it, and a new value does not change a period that is already running. |
