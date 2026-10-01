/**
 * Emitted from native when an in-car surface starts browsing the app:
 *
 * - Android: a media browser client (Android Auto, or any other
 *   `MediaBrowser` controller) connects to the library's browser service
 *   and asks for its root (`onGetRoot`).
 * - iOS: a CarPlay interface controller connects
 *   (`templateApplicationScene:didConnectInterfaceController:`).
 *
 * Fired at most once per connection. Use it to refresh whatever your
 * browse resolver serves (recently played, downloads, …) and then call
 * `setBrowseTree(...)` again with the same root id: Android Auto drops its
 * cached lists and asks again, CarPlay keeps its navigation stack and
 * updates the visible lists in place.
 *
 * The event is only delivered when the JS runtime is up.
 */
export interface BrowseRefreshRequestedEvent {
  /** Platform whose car surface started browsing. */
  platform: 'android' | 'ios';
  /**
   * Android only: package name of the media browser client that connected
   * (`com.google.android.projection.gearhead` for Android Auto). Undefined
   * on iOS.
   */
  package?: string;
}
