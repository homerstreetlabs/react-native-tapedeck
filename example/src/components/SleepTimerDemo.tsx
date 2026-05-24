import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  Event,
  type SleepTimerStatus,
} from '@anojht/react-native-audio-player';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';

import { Button } from './Button';
import { Spacer } from './Spacer';

const formatMs = (ms: number | undefined) => {
  if (ms === undefined) return '—';
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60)
    .toString()
    .padStart(2, '0');
  const s = (total % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
};

export const SleepTimerDemo: React.FC = () => {
  const [status, setStatus] = useState<SleepTimerStatus>({ active: false });
  const [lastEvent, setLastEvent] = useState<string>('');

  useEffect(() => {
    const tick = TrackPlayer.addEventListener(Event.SleepTimerTick, (e) => {
      setStatus({ active: true, mode: e.mode, remainingMs: e.remainingMs });
    });
    const expired = TrackPlayer.addEventListener(
      Event.SleepTimerExpired,
      () => {
        setLastEvent(`expired @ ${new Date().toLocaleTimeString()}`);
        setStatus({ active: false });
      }
    );
    return () => {
      tick.remove();
      expired.remove();
    };
  }, []);

  const refresh = async () => {
    setStatus(await TrackPlayer.getSleepTimer());
  };

  return (
    <BottomSheetScrollView>
      <Spacer />
      <View style={styles.statusBox}>
        <Text style={styles.statusLine}>
          Active: <Text style={styles.value}>{String(status.active)}</Text>
        </Text>
        <Text style={styles.statusLine}>
          Mode:{' '}
          <Text style={styles.value}>
            {status.mode ? JSON.stringify(status.mode) : '—'}
          </Text>
        </Text>
        <Text style={styles.statusLine}>
          Remaining:{' '}
          <Text style={styles.value}>{formatMs(status.remainingMs)}</Text>
        </Text>
        {lastEvent ? (
          <Text style={styles.statusLine}>
            Last event: <Text style={styles.value}>{lastEvent}</Text>
          </Text>
        ) : null}
      </View>
      <Button
        title={'Set 30s timer (5s fade)'}
        type={'primary'}
        onPress={async () => {
          await TrackPlayer.setSleepTimer({
            type: 'duration',
            ms: 30_000,
            fadeMs: 5_000,
          });
          await refresh();
        }}
      />
      <Button
        title={'Set 60s timer (no fade)'}
        type={'primary'}
        onPress={async () => {
          await TrackPlayer.setSleepTimer({ type: 'duration', ms: 60_000 });
          await refresh();
        }}
      />
      <Button
        title={'End of current track'}
        type={'primary'}
        onPress={async () => {
          await TrackPlayer.setSleepTimer({
            type: 'endOfTrack',
            tracksRemaining: 1,
          });
          await refresh();
        }}
      />
      <Button
        title={'End after 2 tracks (3s fade)'}
        type={'primary'}
        onPress={async () => {
          await TrackPlayer.setSleepTimer({
            type: 'endOfTrack',
            tracksRemaining: 2,
            fadeMs: 3_000,
          });
          await refresh();
        }}
      />
      <Button
        title={'Cancel sleep timer'}
        type={'primary'}
        onPress={async () => {
          await TrackPlayer.setSleepTimer(null);
          await refresh();
        }}
      />
      <Button title={'Refresh status'} type={'primary'} onPress={refresh} />
    </BottomSheetScrollView>
  );
};

const styles = StyleSheet.create({
  statusBox: {
    padding: 16,
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#222',
    borderRadius: 8,
  },
  statusLine: {
    color: '#bbb',
    fontSize: 14,
    marginBottom: 4,
  },
  value: {
    color: '#fff',
    fontWeight: '600',
  },
});
