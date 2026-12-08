// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import { useEffect, useState } from 'react';

import { getProgress } from '../trackPlayer';
import { Event } from '../constants';
import type { Progress } from '../interfaces';
import { useTrackPlayerEvents } from './useTrackPlayerEvents';

const INITIAL_STATE = {
  position: 0,
  duration: 0,
  buffered: 0,
};

/**
 * Poll for track progress for the given interval (in miliseconds)
 * @param updateInterval - ms interval
 */
export function useProgress(updateInterval = 1000) {
  const [state, setState] = useState<Progress>(INITIAL_STATE);

  useTrackPlayerEvents([Event.PlaybackActiveTrackChanged], () => {
    setState(INITIAL_STATE);
  });

  useEffect(() => {
    let mounted = true;

    const update = () => {
      try {
        // getProgress() is now synchronous — the value is read from the
        // mirrors maintained by MusicModule (Android) / QueuedAudioPlayer
        // (iOS). No `await` needed; staleness is bounded by the native
        // 250 ms tick.
        const { position, duration, buffered } = getProgress();
        if (!mounted) return;

        setState((currentState) =>
          position === currentState.position &&
          duration === currentState.duration &&
          buffered === currentState.buffered
            ? currentState
            : { position, duration, buffered }
        );
      } catch {
        // Throws only when setupPlayer hasn't been called — fine to ignore
        // since the next poll tick will pick it up once setup completes.
      }
    };

    const poll = () => {
      update();
      if (!mounted) return;
      timeoutId = setTimeout(poll, updateInterval);
    };

    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    poll();

    return () => {
      mounted = false;
      if (timeoutId !== undefined) clearTimeout(timeoutId);
    };
  }, [updateInterval]);

  return state;
}
