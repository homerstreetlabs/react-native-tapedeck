// Modified 2026-05-09 for react-native-audio-player: getPlayWhenReady is now
// synchronous (A.1.a) — read it directly instead of awaiting a Promise.
import { useState, useEffect } from 'react';

import { getPlayWhenReady, addEventListener } from '../trackPlayer';
import { Event } from '../constants';

export const usePlayWhenReady = () => {
  const [playWhenReady, setPlayWhenReady] = useState<boolean | undefined>(
    () => {
      try {
        return getPlayWhenReady();
      } catch {
        // getPlayWhenReady throws if setup hasn't been called yet — return
        // undefined and let the listener below populate it once it is.
        return undefined;
      }
    }
  );
  useEffect(() => {
    const sub = addEventListener(
      Event.PlaybackPlayWhenReadyChanged,
      (event) => {
        setPlayWhenReady(event.playWhenReady);
      }
    );

    return () => {
      sub.remove();
    };
  }, []);

  return playWhenReady;
};
