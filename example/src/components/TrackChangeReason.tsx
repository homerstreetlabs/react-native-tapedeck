import React, { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import TrackPlayer, {
  Event,
  type PlaybackActiveTrackChangedEvent,
} from '@anojht/react-native-audio-player';

/**
 * Shows why the active track last changed. The listener is `async`: a
 * rejection would be caught by the player and, in development, logged
 * with the event's name instead of surfacing as an unhandled rejection.
 */
export const TrackChangeReason: React.FC = () => {
  const [line, setLine] = useState('No track change yet');

  useEffect(() => {
    const subscription = TrackPlayer.addEventListener(
      Event.PlaybackActiveTrackChanged,
      async (event: PlaybackActiveTrackChangedEvent) => {
        const queue = await TrackPlayer.getQueue();
        setLine(
          `Last change: ${event.reason ?? 'unknown'}, ` +
            `${event.lastIndex ?? '–'} → ${event.index ?? '–'} of ${queue.length}`
        );
      }
    );
    return () => subscription.remove();
  }, []);

  return <Text style={styles.text}>{line}</Text>;
};

const styles = StyleSheet.create({
  text: {
    color: '#bbb',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 4,
  },
});
