import React, { useEffect, useState, useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import TrackPlayer from '@anojht/react-native-audio-player';
import type { CacheStats } from '@anojht/react-native-audio-player';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';

import { Spacer } from './Spacer';
import { Button } from './Button';

const FIFTY_MB = 50 * 1024 * 1024;
// An Icecast station: no Content-Length, so prefetch() should reject fast.
const LIVE_URL = 'https://ice1.somafm.com/groovesalad-128-mp3';

/**
 * Demo cache sheet — exercises the C1 audio-cache API.
 *
 *   - Configures a 50 MB cap on mount.
 *   - Refreshes `getCacheStats()` when the user pulls the sheet open.
 *   - Buttons to prefetch the active track, evict it, or wipe the cache.
 *   - A button that prefetches a live stream, which should reject with
 *     `prefetch_failed` instead of downloading without end.
 */
export const CacheSheet: React.FC = () => {
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [livePrefetch, setLivePrefetch] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await TrackPlayer.getCacheStats();
      setStats(next);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await TrackPlayer.configureAudioCache({
          maxBytes: FIFTY_MB,
          // Example transform: strip query string. Comment out to use the
          // default URL-keyed behaviour.
          cacheKeyTransform: (url: string) => {
            try {
              const u = new URL(url);
              return u.origin + u.pathname;
            } catch {
              return url;
            }
          },
        });
        await refresh();
      } catch (e) {
        setError(String(e));
      }
    })();
  }, [refresh]);

  const onPrefetchActive = async () => {
    const t = await TrackPlayer.getActiveTrack();
    if (t?.url && typeof t.url === 'string') {
      await TrackPlayer.prefetch(t.url);
      await refresh();
    }
  };

  const onEvictActive = async () => {
    const t = await TrackPlayer.getActiveTrack();
    if (t?.url && typeof t.url === 'string') {
      await TrackPlayer.evictFromCache(t.url);
      await refresh();
    }
  };

  const onPrefetchLive = async () => {
    const startedAt = Date.now();
    setLivePrefetch('prefetching live stream…');
    try {
      await TrackPlayer.prefetch(LIVE_URL);
      setLivePrefetch(`live prefetch resolved in ${Date.now() - startedAt} ms`);
    } catch (e) {
      const code = (e as { code?: string }).code ?? String(e);
      setLivePrefetch(
        `live prefetch rejected ${code} in ${Date.now() - startedAt} ms`
      );
    }
  };

  const onClear = async () => {
    await TrackPlayer.clearCache();
    await refresh();
  };

  return (
    <BottomSheetScrollView>
      <Spacer />
      <View style={styles.statsContainer}>
        <Text style={styles.stat}>bytesUsed: {stats?.bytesUsed ?? 0}</Text>
        <Text style={styles.stat}>itemCount: {stats?.itemCount ?? 0}</Text>
        <Text style={styles.stat}>hits: {stats?.hits ?? 0}</Text>
        <Text style={styles.stat}>misses: {stats?.misses ?? 0}</Text>
        {livePrefetch ? <Text style={styles.stat}>{livePrefetch}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>
      <Button title={'Refresh Stats'} onPress={refresh} type={'primary'} />
      <Button
        title={'Prefetch Active Track'}
        onPress={onPrefetchActive}
        type={'primary'}
      />
      <Button
        title={'Evict Active Track'}
        onPress={onEvictActive}
        type={'primary'}
      />
      <Button
        title={'Prefetch Live Stream'}
        onPress={onPrefetchLive}
        type={'primary'}
      />
      <Button title={'Clear Cache'} onPress={onClear} type={'primary'} />
    </BottomSheetScrollView>
  );
};

const styles = StyleSheet.create({
  statsContainer: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  stat: {
    color: 'white',
    fontFamily: 'Menlo',
    fontSize: 14,
  },
  error: {
    color: '#ff6464',
    marginTop: 6,
  },
});
