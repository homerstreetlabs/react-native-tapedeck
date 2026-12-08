// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import { useState, useEffect } from 'react';

import { getActiveTrack } from '../trackPlayer';
import { Event } from '../constants';
import type { Track } from '../interfaces/Track';
import { useTrackPlayerEvents } from './useTrackPlayerEvents';
import { useResyncOnForeground } from './useResyncOnForeground';

/**
 * The currently-active queue item (or `undefined` when nothing is
 * loaded). Re-renders on:
 *
 *   - {@link Event.PlaybackActiveTrackChanged} — track transitions.
 *   - {@link Event.MediaMetadataChanged} — in-place metadata mutations
 *     (ICY/ID3 merges driven by `mergeStreamMetadata`, or a host-app
 *     `updateMetadataForTrack` call on the active index).
 *
 * The Track returned by a merge event carries the union of the
 * original queue fields plus whatever the stream provided. Stream
 * metadata is partial by nature — e.g. an ICY `StreamTitle` update
 * only ships the title — so the merged Track may have fields you
 * didn't expect to see refreshed and others left at their previous
 * values. Don't assume the shape is stable across consecutive renders.
 *
 * For new code, prefer the alias {@link useActiveMediaItem} — same
 * behaviour, Media3 / MPMediaItem-aligned naming.
 */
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

  // While the app is backgrounded on Android, track transitions are
  // delivered to the headless JS runtime rather than this one, so a
  // track advancing (or the queue being cleared) from the notification
  // shade / Android Auto leaves this stale. Unlike the mount seed above
  // this overwrites unconditionally — on foreground, native wins.
  useResyncOnForeground(() => {
    getActiveTrack()
      .then((current) => setTrack(current ?? undefined))
      .catch(() => {
        // Throws only before setup, which also means no active track.
      });
  });

  return track;
};
