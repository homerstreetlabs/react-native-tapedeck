import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

/**
 * Run `resync` whenever the app returns to the foreground.
 *
 * Hooks that mirror native player state are event-driven: they seed once
 * on mount and then track `addEventListener` updates. That breaks while
 * the app is backgrounded on Android, because playback events are
 * delivered to the headless JS runtime rather than to the foreground
 * one — so a pause from the notification shade, Android Auto, or a
 * Bluetooth button updates the player and the background runtime while
 * the foreground hook keeps its last-known value. Coming back to the app
 * then shows stale UI (a play button while audio is paused) until
 * something else happens to emit an event.
 *
 * Re-reading native state on foreground closes that gap. The callback is
 * held in a ref so callers don't have to memoize it, and the AppState
 * subscription is set up exactly once.
 *
 * Internal — not exported from the package's public hook surface.
 */
export function useResyncOnForeground(resync: () => void) {
  const resyncRef = useRef(resync);
  resyncRef.current = resync;

  useEffect(() => {
    const onChange = (next: AppStateStatus) => {
      if (next === 'active') {
        resyncRef.current();
      }
    };

    const subscription = AppState.addEventListener('change', onChange);
    return () => {
      subscription.remove();
    };
  }, []);
}
