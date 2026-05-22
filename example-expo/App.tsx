import { useEffect, useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  Capability,
  State,
  usePlaybackState,
  useProgress,
} from 'react-native-audio-player';

const TRACKS = [
  {
    id: 'soundhelix-1',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
    title: 'SoundHelix Song 1',
    artist: 'T. Schürger',
    artwork: 'https://picsum.photos/seed/audio1/512',
  },
  {
    id: 'soundhelix-2',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
    title: 'SoundHelix Song 2',
    artist: 'T. Schürger',
    artwork: 'https://picsum.photos/seed/audio2/512',
  },
];

async function setup() {
  await TrackPlayer.setupPlayer();
  await TrackPlayer.updateOptions({
    capabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
      Capability.SkipToPrevious,
      Capability.SeekTo,
    ],
    notificationCapabilities: [Capability.Play, Capability.Pause],
  });
  await TrackPlayer.add(TRACKS);
}

export default function App() {
  const [ready, setReady] = useState(false);
  const { state } = usePlaybackState();
  const { position, duration } = useProgress();

  useEffect(() => {
    setup()
      .then(() => setReady(true))
      .catch(console.warn);
  }, []);

  if (!ready) {
    return (
      <View style={styles.container}>
        <Text>Initialising player…</Text>
      </View>
    );
  }

  const isPlaying = state === State.Playing;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>react-native-audio-player on Expo SDK 55</Text>
      <Text style={styles.meta}>
        {position.toFixed(0)}s / {duration.toFixed(0)}s — {state}
      </Text>
      <View style={styles.row}>
        <Button title="Prev" onPress={() => TrackPlayer.skipToPrevious()} />
        <Button
          title={isPlaying ? 'Pause' : 'Play'}
          onPress={() => (isPlaying ? TrackPlayer.pause() : TrackPlayer.play())}
        />
        <Button title="Next" onPress={() => TrackPlayer.skipToNext()} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 16,
  },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  meta: { fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: 12 },
});
