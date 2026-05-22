import { useState, useEffect } from 'react';

import { getActiveTrack } from '../trackPlayer';
import { Event } from '../constants';
import type { Track } from '../interfaces/Track';
import { useTrackPlayerEvents } from './useTrackPlayerEvents';

export const useActiveTrack = (): Track | undefined => {
  const [track, setTrack] = useState<Track | undefined>();

  // Sets the initial index (if still undefined)
  useEffect(() => {
    let unmounted = false;
    getActiveTrack()
      .then((initialTrack) => {
        if (unmounted) return;
        setTrack((currentTrack) => currentTrack ?? initialTrack ?? undefined);
      })
      .catch(() => {
        // throws when you haven't yet setup, which is fine because it also
        // means there's no active track
      });
    return () => {
      unmounted = true;
    };
  }, []);

  // Listen on both events so callers see in-item metadata mutations
  // (ICY/ID3 stream merges, host-app updateMetadataForTrack on the
  // active index) without a full track-change. The handler signature
  // accepts both payload shapes — `PlaybackActiveTrackChanged.track`
  // and `MediaMetadataChanged.track` — and ignores everything else.
  useTrackPlayerEvents(
    [Event.PlaybackActiveTrackChanged, Event.MediaMetadataChanged],
    async (event) => {
      const next = (event as { track?: Track | null }).track;
      setTrack(next ?? undefined);
    }
  );

  return track;
};
