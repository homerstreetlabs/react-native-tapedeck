import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  Event,
  type PreloadCompletedEvent,
  type PreloadFailedEvent,
  type PreloadProgressEvent,
} from '@anojht/react-native-audio-player';

import { Button } from './Button';

type Status = {
  [trackIndex: number]:
    | { state: 'progress'; bytesLoaded: number; bytesTotal?: number }
    | { state: 'completed' }
    | { state: 'failed'; reason: string; error?: string };
};

/**
 * Demo for the B3 Preloading API.
 *
 * Renders two buttons (preload next 2 / cancel) and a status row per
 * upcoming track that updates as PreloadProgress / PreloadCompleted /
 * PreloadFailed events arrive from the native layer.
 */
export const PreloadDemo: React.FC = () => {
  const [status, setStatus] = useState<Status>({});

  useEffect(() => {
    const subProgress = TrackPlayer.addEventListener(
      Event.PreloadProgress,
      (e: PreloadProgressEvent) => {
        setStatus((s) => ({
          ...s,
          [e.trackIndex]: {
            state: 'progress',
            bytesLoaded: e.bytesLoaded,
            bytesTotal: e.bytesTotal,
          },
        }));
      }
    );
    const subDone = TrackPlayer.addEventListener(
      Event.PreloadCompleted,
      (e: PreloadCompletedEvent) => {
        setStatus((s) => ({ ...s, [e.trackIndex]: { state: 'completed' } }));
      }
    );
    const subFail = TrackPlayer.addEventListener(
      Event.PreloadFailed,
      (e: PreloadFailedEvent) => {
        setStatus((s) => ({
          ...s,
          [e.trackIndex]: {
            state: 'failed',
            reason: e.reason,
            error: e.error,
          },
        }));
      }
    );
    return () => {
      subProgress.remove();
      subDone.remove();
      subFail.remove();
    };
  }, []);

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Preload Demo</Text>
      <View style={styles.row}>
        <Button
          title="Preload next 2"
          onPress={() => TrackPlayer.preloadNext(2)}
        />
        <Button
          title="Cancel preload"
          onPress={() => TrackPlayer.cancelPreload()}
          type="secondary"
        />
      </View>
      <View style={styles.statusList}>
        {Object.keys(status).length === 0 ? (
          <Text style={styles.dim}>No preload events yet.</Text>
        ) : (
          Object.entries(status).map(([idx, s]) => (
            <Text key={idx} style={styles.status}>
              Track #{idx}: {formatStatus(s)}
            </Text>
          ))
        )}
      </View>
    </View>
  );
};

function formatStatus(s: Status[number]): string {
  switch (s.state) {
    case 'progress':
      return s.bytesTotal
        ? `loading ${s.bytesLoaded}/${s.bytesTotal}B`
        : `loading ${s.bytesLoaded}B`;
    case 'completed':
      return 'completed';
    case 'failed':
      return `failed (${s.reason}${s.error ? `: ${s.error}` : ''})`;
  }
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  heading: {
    color: '#FFD479',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
  },
  statusList: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  status: {
    color: '#EEE',
    fontSize: 13,
    paddingVertical: 2,
  },
  dim: {
    color: '#888',
    fontSize: 13,
    fontStyle: 'italic',
  },
});
