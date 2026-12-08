// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import { useEffect, useState } from 'react';

import { getPlaybackState, addEventListener } from '../trackPlayer';
import { Event } from '../constants';
import type { PlaybackState } from '../interfaces';
import { useResyncOnForeground } from './useResyncOnForeground';

/**
 * Get current playback state and subsequent updates.
 *
 * Note: While it is fetching the initial state from the native module, the
 * returned state property will be `undefined`.
 * */
export const usePlaybackState = (): PlaybackState | { state: undefined } => {
  const [playbackState, setPlaybackState] = useState<
    PlaybackState | { state: undefined }
  >({
    state: undefined,
  });
  useEffect(() => {
    let mounted = true;

    getPlaybackState()
      .then((fetchedState) => {
        if (!mounted) return;
        // Only set the state if it wasn't already set by the Event.PlaybackState listener below:
        setPlaybackState((currentState) =>
          currentState.state ? currentState : fetchedState
        );
      })
      .catch(() => {
        /** getState only throw while you haven't yet setup, ignore failure. */
      });

    const sub = addEventListener(Event.PlaybackState, (state) => {
      setPlaybackState(state);
    });

    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  // Same staleness window as usePlayWhenReady: while backgrounded on
  // Android, state changes are delivered to the headless JS runtime, so
  // this copy can be out of date by the time the user comes back.
  // Unlike the mount seed above this deliberately overwrites whatever we
  // hold — on foreground, native is the source of truth.
  useResyncOnForeground(() => {
    getPlaybackState()
      .then(setPlaybackState)
      .catch(() => {
        /** Throws only before setup; nothing to resync in that case. */
      });
  });

  return playbackState;
};
