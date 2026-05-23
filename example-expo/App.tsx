import { useEffect, useRef, useState, useCallback } from 'react';
import {
  Alert,
  Button,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import TrackPlayer, {
  Capability,
  Event,
  RepeatMode,
  type Track,
  useActiveMediaItem,
  useIsPlaying,
  usePlaybackState,
  useProgress,
  useTrackPlayerEvents,
} from '@anojht/react-native-audio-player';

// ─── Sample tracks ───────────────────────────────────────────────

const TRACKS = [
  {
    mediaId: 'soundhelix-1',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3',
    title: 'Soundhelix Song 1',
    artist: 'T. Schurger',
    artwork: 'https://picsum.photos/seed/audio1/512',
    duration: 373,
    extras: { genre: 'Electronic', bpm: 128 },
  },
  {
    mediaId: 'soundhelix-2',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-2.mp3',
    title: 'Soundhelix Song 2',
    artist: 'T. Schurger',
    artwork: 'https://picsum.photos/seed/audio2/512',
    duration: 401,
    extras: { genre: 'Electronic', bpm: 120 },
  },
  {
    mediaId: 'soundhelix-3',
    url: 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-3.mp3',
    title: 'Soundhelix Song 3',
    artist: 'T. Schurger',
    artwork: 'https://picsum.photos/seed/audio3/512',
    duration: 315,
    extras: { genre: 'Electronic', bpm: 135 },
  },
];

// ─── Setup ───────────────────────────────────────────────────────

async function setup() {
  await TrackPlayer.setupPlayer({
    autoUpdateMetadata: true,
  });
  await TrackPlayer.updateOptions({
    capabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
      Capability.SkipToPrevious,
      Capability.SeekTo,
      Capability.JumpForward,
      Capability.JumpBackward,
      Capability.Stop,
    ],
    notificationCapabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
      Capability.SkipToPrevious,
    ],
    forwardJumpInterval: 15,
    backwardJumpInterval: 15,
    progressUpdateEventInterval: 1,
  });
  await TrackPlayer.add(TRACKS);
}

// ─── App ─────────────────────────────────────────────────────────

export default function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setup()
      .then(() => setReady(true))
      .catch((e) => Alert.alert('Setup failed', String(e)));
  }, []);

  if (!ready) {
    return (
      <View style={s.center}>
        <Text style={s.title}>Initialising player...</Text>
      </View>
    );
  }

  return (
    <ScrollView
      style={s.root}
      contentContainerStyle={s.scroll}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={s.heading}>react-native-audio-player</Text>
      <Text style={s.subheading}>Expo SDK 55 Example</Text>

      <NowPlaying />
      <ProgressBar />
      <TransportControls />
      <Section title="Volume & Rate">
        <VolumeRate />
      </Section>
      <Section title="Repeat Mode">
        <RepeatModeControl />
      </Section>
      <Section title="Queue">
        <QueueView />
      </Section>
      <Section title="Sync Getters (JSI)">
        <SyncGettersDemo />
      </Section>
      <Section title="Sleep Timer">
        <SleepTimerDemo />
      </Section>
      <Section title="Audio Cache">
        <CacheDemo />
      </Section>
      <Section title="AirPlay (iOS)">
        <AirPlayDemo />
      </Section>
      <Section title="Chromecast">
        <CastDemo />
      </Section>
      <Section title="Preloading">
        <PreloadDemo />
      </Section>
      <Section title="Update Metadata">
        <MetadataUpdateDemo />
      </Section>
      <Section title="Progress Sync">
        <ProgressSyncDemo />
      </Section>
      <Section title="Player Options">
        <PlayerOptionsDemo />
      </Section>
      <Section title="Track Extras">
        <ExtrasDemo />
      </Section>
      <Section title="Event Log">
        <EventLog />
      </Section>
      <View style={{ height: 80 }} />
    </ScrollView>
  );
}

// ─── Now Playing ─────────────────────────────────────────────────

function NowPlaying() {
  const item = useActiveMediaItem();
  const { state } = usePlaybackState();

  return (
    <View style={s.card}>
      <Text style={s.trackTitle}>{item?.title ?? 'No track loaded'}</Text>
      <Text style={s.trackArtist}>{item?.artist ?? ''}</Text>
      <Text style={s.meta}>
        State: {state ?? 'unknown'} | mediaId: {item?.mediaId ?? '—'}
      </Text>
    </View>
  );
}

// ─── Progress Bar ────────────────────────────────────────────────

function ProgressBar() {
  const { position, duration, buffered } = useProgress(250);

  return (
    <View style={s.card}>
      <View style={s.progressTrack}>
        <View
          style={[
            s.progressBuffered,
            { width: duration > 0 ? `${(buffered / duration) * 100}%` : '0%' },
          ]}
        />
        <View
          style={[
            s.progressFill,
            {
              width:
                duration > 0 ? `${(position / duration) * 100}%` : '0%',
            },
          ]}
        />
      </View>
      <View style={s.row}>
        <Text style={s.mono}>{fmt(position)}</Text>
        <Pressable onPress={() => TrackPlayer.seekBy(-15)}>
          <Text style={s.link}>-15s</Text>
        </Pressable>
        <Pressable onPress={() => TrackPlayer.seekBy(15)}>
          <Text style={s.link}>+15s</Text>
        </Pressable>
        <Text style={s.mono}>{fmt(duration)}</Text>
      </View>
    </View>
  );
}

// ─── Transport Controls ──────────────────────────────────────────

function TransportControls() {
  const { playing } = useIsPlaying();

  return (
    <View style={[s.card, s.row]}>
      <Button title="Prev" onPress={() => TrackPlayer.skipToPrevious()} />
      <Button
        title={playing ? 'Pause' : 'Play'}
        onPress={() => (playing ? TrackPlayer.pause() : TrackPlayer.play())}
      />
      <Button title="Next" onPress={() => TrackPlayer.skipToNext()} />
      <Button title="Stop" onPress={() => TrackPlayer.stop()} />
    </View>
  );
}

// ─── Volume & Rate ───────────────────────────────────────────────

function VolumeRate() {
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);

  return (
    <View>
      <View style={s.row}>
        <Text style={s.label}>Volume: {volume.toFixed(1)}</Text>
        {[0, 0.25, 0.5, 0.75, 1].map((v) => (
          <Pressable
            key={v}
            onPress={() => {
              setVolume(v);
              TrackPlayer.setVolume(v);
            }}
          >
            <Text style={[s.chip, volume === v && s.chipActive]}>
              {v === 0 ? 'Mute' : `${(v * 100).toFixed(0)}%`}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={[s.row, { marginTop: 8 }]}>
        <Text style={s.label}>Rate: {rate.toFixed(1)}x</Text>
        {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
          <Pressable
            key={r}
            onPress={() => {
              setRate(r);
              TrackPlayer.setRate(r);
            }}
          >
            <Text style={[s.chip, rate === r && s.chipActive]}>{r}x</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// ─── Repeat Mode ─────────────────────────────────────────────────

function RepeatModeControl() {
  const [mode, setMode] = useState(RepeatMode.Off);
  const modes = [
    { label: 'Off', value: RepeatMode.Off },
    { label: 'Track', value: RepeatMode.Track },
    { label: 'Queue', value: RepeatMode.Queue },
  ];

  return (
    <View style={s.row}>
      {modes.map((m) => (
        <Pressable
          key={m.value}
          onPress={() => {
            setMode(m.value);
            TrackPlayer.setRepeatMode(m.value);
          }}
        >
          <Text style={[s.chip, mode === m.value && s.chipActive]}>
            {m.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

// ─── Queue ───────────────────────────────────────────────────────

function QueueView() {
  const [queue, setQueue] = useState<Track[]>([]);
  const activeIndex = TrackPlayer.getActiveTrackIndex();

  const refresh = useCallback(() => {
    setQueue(TrackPlayer.getQueue());
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useTrackPlayerEvents(
    [Event.PlaybackActiveTrackChanged],
    () => refresh()
  );

  return (
    <View>
      {queue.map((t, i) => (
        <View key={`${t.mediaId ?? t.url}-${i}`} style={s.queueRow}>
          <Text
            style={[s.queueItem, i === activeIndex && s.queueItemActive]}
            numberOfLines={1}
          >
            {i + 1}. {t.title ?? t.url}
          </Text>
          <View style={s.row}>
            <Pressable onPress={() => TrackPlayer.skip(i)}>
              <Text style={s.link}>Play</Text>
            </Pressable>
            <Pressable
              onPress={async () => {
                await TrackPlayer.remove(i);
                refresh();
              }}
            >
              <Text style={[s.link, { color: '#c00' }]}>Remove</Text>
            </Pressable>
          </View>
        </View>
      ))}
      <View style={[s.row, { marginTop: 8 }]}>
        <Button
          title="Add Track 1 Again"
          onPress={async () => {
            await TrackPlayer.add(TRACKS[0]!);
            refresh();
          }}
        />
        <Button
          title="Reset Queue"
          onPress={async () => {
            await TrackPlayer.reset();
            await TrackPlayer.add(TRACKS);
            refresh();
          }}
        />
      </View>
    </View>
  );
}

// ─── Sync Getters Demo ──────────────────────────────────────────

function SyncGettersDemo() {
  const [snapshot, setSnapshot] = useState('');

  return (
    <View>
      <Button
        title="Read All Sync Getters"
        onPress={() => {
          const progress = TrackPlayer.getProgress();
          const queue = TrackPlayer.getQueue();
          const playing = TrackPlayer.isPlaying();
          const pwr = TrackPlayer.getPlayWhenReady();
          const idx = TrackPlayer.getActiveTrackIndex();
          setSnapshot(
            [
              `isPlaying: ${playing}`,
              `playWhenReady: ${pwr}`,
              `activeTrackIndex: ${idx}`,
              `position: ${progress.position.toFixed(1)}s`,
              `duration: ${progress.duration.toFixed(1)}s`,
              `buffered: ${progress.buffered.toFixed(1)}s`,
              `queue length: ${queue.length}`,
            ].join('\n')
          );
        }}
      />
      {snapshot ? <Text style={s.code}>{snapshot}</Text> : null}
    </View>
  );
}

// ─── Sleep Timer Demo ────────────────────────────────────────────

function SleepTimerDemo() {
  const [remaining, setRemaining] = useState<number | null>(null);

  useTrackPlayerEvents([Event.SleepTimerTick], (e) => {
    const evt = e as unknown as { remainingMs?: number };
    setRemaining(evt.remainingMs ?? null);
  });

  useTrackPlayerEvents([Event.SleepTimerExpired], () => {
    setRemaining(null);
    Alert.alert('Sleep Timer', 'Timer expired — playback paused.');
  });

  return (
    <View>
      {remaining !== null && (
        <Text style={s.meta}>
          Remaining: {Math.ceil(remaining / 1000)}s
        </Text>
      )}
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        <Button
          title="30s"
          onPress={() =>
            TrackPlayer.setSleepTimer({ type: 'duration', ms: 30_000 })
          }
        />
        <Button
          title="1 min"
          onPress={() =>
            TrackPlayer.setSleepTimer({ type: 'duration', ms: 60_000 })
          }
        />
        <Button
          title="30s + fade"
          onPress={() =>
            TrackPlayer.setSleepTimer({
              type: 'duration',
              ms: 30_000,
              fadeMs: 10_000,
            })
          }
        />
        <Button
          title="End of Track"
          onPress={() =>
            TrackPlayer.setSleepTimer({ type: 'endOfTrack' })
          }
        />
        <Button
          title="Cancel"
          color="#c00"
          onPress={() => TrackPlayer.setSleepTimer(null)}
        />
      </View>
    </View>
  );
}

// ─── Cache Demo ──────────────────────────────────────────────────

function CacheDemo() {
  const [stats, setStats] = useState('');

  return (
    <View>
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        <Button
          title="Enable (50 MB)"
          onPress={async () => {
            await TrackPlayer.configureAudioCache({
              maxBytes: 50 * 1024 * 1024,
            });
            Alert.alert('Cache', 'Enabled (50 MB max)');
          }}
        />
        <Button
          title="Prefetch Track 2"
          onPress={async () => {
            await TrackPlayer.prefetch(TRACKS[1]!.url);
            Alert.alert('Cache', 'Prefetched Track 2');
          }}
        />
        <Button
          title="Stats"
          onPress={async () => {
            const s = await TrackPlayer.getCacheStats();
            setStats(JSON.stringify(s, null, 2));
          }}
        />
        <Button
          title="Clear"
          color="#c00"
          onPress={async () => {
            await TrackPlayer.clearCache();
            Alert.alert('Cache', 'Cleared');
          }}
        />
      </View>
      {stats ? <Text style={s.code}>{stats}</Text> : null}
    </View>
  );
}

// ─── AirPlay Demo ────────────────────────────────────────────────

function AirPlayDemo() {
  if (Platform.OS !== 'ios') {
    return <Text style={s.meta}>AirPlay is iOS-only.</Text>;
  }

  return (
    <View>
      <Text style={s.meta}>
        Tap the button below to open the system AirPlay route picker.
        Requires a real device with an AirPlay receiver on the network.
      </Text>
      <View style={{ marginTop: 8 }}>
        <Button
          title="Present AirPlay Picker"
          onPress={() => TrackPlayer.presentAirPlayPicker()}
        />
      </View>
    </View>
  );
}

// ─── Cast (Chromecast) Demo ──────────────────────────────────────

function CastDemo() {
  const [castState, setCastState] = useState<string>('unknown');
  const [devices, setDevices] = useState<{ id: string; name: string }[]>([]);

  useTrackPlayerEvents([Event.CastStateChanged], (e) => {
    const evt = e as unknown as { state?: string };
    setCastState(evt.state ?? 'unknown');
  });

  const refreshDevices = useCallback(async () => {
    try {
      const state = await TrackPlayer.castGetState();
      setCastState(state);
      const devs = await TrackPlayer.castGetDevices();
      setDevices(devs);
    } catch {
      setCastState('unavailable');
      setDevices([]);
    }
  }, []);

  return (
    <View>
      <Text style={s.meta}>
        Cast state: {castState}
        {'\n'}Devices: {devices.length === 0 ? 'none found' : ''}
      </Text>
      {devices.map((d) => (
        <View key={d.id} style={s.queueRow}>
          <Text style={s.queueItem}>{d.name}</Text>
          <Pressable
            onPress={async () => {
              try {
                await TrackPlayer.castConnect(d.id);
                Alert.alert('Cast', `Connecting to ${d.name}...`);
              } catch (err) {
                Alert.alert('Cast', String(err));
              }
            }}
          >
            <Text style={s.link}>Connect</Text>
          </Pressable>
        </View>
      ))}
      <View style={[s.row, { marginTop: 8 }]}>
        <Button title="Scan Devices" onPress={refreshDevices} />
        <Button
          title="Disconnect"
          color="#c00"
          onPress={async () => {
            await TrackPlayer.castDisconnect();
            refreshDevices();
          }}
        />
      </View>
      <Text style={s.meta}>
        Note: Cast requires the Cast SDK opt-in via the Expo config plugin
        (androidCast: true) or the Gradle property
        react_native_audio_player_enable_cast=true. Without it, state
        reports 'no-devices' and device list is empty.
      </Text>
    </View>
  );
}

// ─── Preload Demo ────────────────────────────────────────────────

function PreloadDemo() {
  const [status, setStatus] = useState('idle');

  useTrackPlayerEvents([Event.PreloadCompleted], (e) => {
    const evt = e as unknown as { trackIndex?: number };
    setStatus(`Completed: track ${evt.trackIndex}`);
  });
  useTrackPlayerEvents([Event.PreloadFailed], (e) => {
    const evt = e as unknown as { trackIndex?: number; reason?: string };
    setStatus(`Failed: track ${evt.trackIndex} (${evt.reason ?? '?'})`);
  });
  useTrackPlayerEvents([Event.PreloadProgress], (e) => {
    const evt = e as unknown as {
      trackIndex?: number;
      bytesLoaded?: number;
    };
    setStatus(
      `Loading track ${evt.trackIndex}: ${((evt.bytesLoaded ?? 0) / 1024).toFixed(0)} KB`
    );
  });

  return (
    <View>
      <Text style={s.meta}>Status: {status}</Text>
      <View style={[s.row, { marginTop: 8 }]}>
        <Button
          title="Preload Next 1"
          onPress={() => {
            setStatus('preloading...');
            TrackPlayer.preloadNext(1);
          }}
        />
        <Button
          title="Preload Next 2"
          onPress={() => {
            setStatus('preloading...');
            TrackPlayer.preloadNext(2);
          }}
        />
        <Button
          title="Cancel"
          color="#c00"
          onPress={() => {
            TrackPlayer.cancelPreload();
            setStatus('cancelled');
          }}
        />
      </View>
      <Text style={s.meta}>
        Preloading buffers upcoming tracks in the background for
        gapless-like transitions and instant skip-forward.
      </Text>
    </View>
  );
}

// ─── Metadata Update Demo ────────────────────────────────────────

function MetadataUpdateDemo() {
  const item = useActiveMediaItem();

  return (
    <View>
      <Text style={s.meta}>
        Current title: {item?.title ?? '—'}
      </Text>
      <View style={[s.row, { marginTop: 8 }]}>
        <Button
          title="Set Title → 'Live Now!'"
          onPress={async () => {
            const idx = TrackPlayer.getActiveTrackIndex();
            if (idx !== undefined) {
              await TrackPlayer.updateMetadataForTrack(idx, {
                title: 'Live Now!',
              });
            }
          }}
        />
        <Button
          title="Restore Original"
          onPress={async () => {
            const idx = TrackPlayer.getActiveTrackIndex();
            if (idx !== undefined && idx < TRACKS.length) {
              await TrackPlayer.updateMetadataForTrack(idx, {
                title: TRACKS[idx]!.title,
              });
            }
          }}
        />
      </View>
      <Text style={s.meta}>
        updateMetadataForTrack mutates the queue item in place and
        pushes the change to the lock screen / notification / CarPlay /
        Android Auto. useActiveMediaItem re-renders automatically.
      </Text>
    </View>
  );
}

// ─── Progress Sync Demo ─────────────────────────────────────────

function ProgressSyncDemo() {
  const [syncActive, setSyncActive] = useState(false);
  const [lastKnown, setLastKnown] = useState<string>('');
  const item = useActiveMediaItem();

  return (
    <View>
      <Text style={s.meta}>
        Progress Sync POSTs the current position to an HTTP endpoint on
        a schedule and persists the last-known position in a native
        cache that survives hard kills.
      </Text>
      <View style={[s.row, { marginTop: 8, flexWrap: 'wrap' }]}>
        <Button
          title={syncActive ? 'Sync Active' : 'Enable (mock)'}
          onPress={async () => {
            if (syncActive) return;
            await TrackPlayer.configureProgressSync({
              endpoint: 'https://httpbin.org/post',
              intervalMs: 10_000,
            });
            setSyncActive(true);
            Alert.alert(
              'Progress Sync',
              'Enabled — POSTing to httpbin.org/post every 10s while playing.'
            );
          }}
        />
        <Button
          title="Disable"
          color="#c00"
          onPress={async () => {
            await TrackPlayer.configureProgressSync(null);
            setSyncActive(false);
          }}
        />
        <Button
          title="Flush Now"
          onPress={() => TrackPlayer.flushProgressSync()}
        />
        <Button
          title="Get Last Position"
          onPress={async () => {
            const trackId = item?.mediaId ?? item?.url;
            if (!trackId) {
              setLastKnown('No active track');
              return;
            }
            const pos = await TrackPlayer.getLastKnownPosition(trackId);
            setLastKnown(pos ? JSON.stringify(pos, null, 2) : 'null');
          }}
        />
        <Button
          title="Clear All"
          onPress={() => TrackPlayer.clearLastKnownPosition(null)}
        />
      </View>
      {lastKnown ? <Text style={s.code}>{lastKnown}</Text> : null}
    </View>
  );
}

// ─── Player Options Demo ─────────────────────────────────────────

function PlayerOptionsDemo() {
  const [mergeMetadata, setMergeMetadata] = useState(true);
  const [airpodsSkip, setAirpodsSkip] = useState(false);

  return (
    <View>
      <View style={s.optionRow}>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>mergeStreamMetadata</Text>
          <Text style={s.meta}>
            Auto-merge ICY/ID3 stream metadata into the active item and
            push to lock screen / CarPlay / Auto.
          </Text>
        </View>
        <Pressable
          onPress={() => {
            const next = !mergeMetadata;
            setMergeMetadata(next);
            TrackPlayer.updateOptions({ mergeStreamMetadata: next });
          }}
        >
          <Text style={[s.chip, mergeMetadata && s.chipActive]}>
            {mergeMetadata ? 'ON' : 'OFF'}
          </Text>
        </Pressable>
      </View>

      {Platform.OS === 'ios' && (
        <View style={[s.optionRow, { marginTop: 12 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.label}>iosNextPreviousCommandsSkip</Text>
            <Text style={s.meta}>
              Re-route AirPods double/triple-press to seek by jump interval
              instead of changing tracks.
            </Text>
          </View>
          <Pressable
            onPress={() => {
              const next = !airpodsSkip;
              setAirpodsSkip(next);
              TrackPlayer.updateOptions({
                iosNextPreviousCommandsSkip: next,
              });
            }}
          >
            <Text style={[s.chip, airpodsSkip && s.chipActive]}>
              {airpodsSkip ? 'ON' : 'OFF'}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

// ─── Track Extras Demo ───────────────────────────────────────────

function ExtrasDemo() {
  const item = useActiveMediaItem();

  const extras = item?.extras;
  if (!extras) {
    return <Text style={s.meta}>No extras on active track</Text>;
  }

  return (
    <View>
      <Text style={s.meta}>Track.extras (JSON-serialisable app metadata):</Text>
      <Text style={s.code}>{JSON.stringify(extras, null, 2)}</Text>
    </View>
  );
}

// ─── Event Log ───────────────────────────────────────────────────

const LOG_EVENTS = [
  Event.PlaybackState,
  Event.PlaybackActiveTrackChanged,
  Event.PlaybackError,
  Event.MediaMetadataChanged,
  Event.MetadataCommonReceived,
  Event.SleepTimerExpired,
  Event.PreloadProgress,
  Event.PreloadCompleted,
  Event.PreloadFailed,
  Event.RemotePlay,
  Event.RemotePause,
  Event.RemoteNext,
  Event.RemotePrevious,
  Event.RemoteSeek,
  Event.RemoteJumpForward,
  Event.RemoteJumpBackward,
] as const;

type LogEntry = { id: number; ts: string; name: string; data: string };

function EventLog() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const counter = useRef(0);

  useTrackPlayerEvents([...LOG_EVENTS], (event) => {
    const { type, ...rest } = event as Record<string, unknown>;
    const entry: LogEntry = {
      id: counter.current++,
      ts: new Date().toLocaleTimeString(),
      name: String(type),
      data: JSON.stringify(rest).slice(0, 120),
    };
    setEntries((prev) => [entry, ...prev].slice(0, 50));
  });

  if (entries.length === 0) {
    return <Text style={s.meta}>Waiting for events...</Text>;
  }

  return (
    <View style={{ maxHeight: 240 }}>
      <FlatList
        data={entries}
        keyExtractor={(e) => String(e.id)}
        renderItem={({ item: e }) => (
          <View style={s.logRow}>
            <Text style={s.logTime}>{e.ts}</Text>
            <Text style={s.logName}>{e.name}</Text>
            <Text style={s.logData} numberOfLines={1}>
              {e.data}
            </Text>
          </View>
        )}
        nestedScrollEnabled
      />
    </View>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function fmt(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// ─── Styles ──────────────────────────────────────────────────────

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f5f5f5' },
  scroll: { padding: 16, paddingTop: 60 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heading: { fontSize: 22, fontWeight: '700', textAlign: 'center' },
  subheading: {
    fontSize: 14,
    color: '#888',
    textAlign: 'center',
    marginBottom: 16,
  },
  title: { fontSize: 18, fontWeight: '600' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  trackTitle: { fontSize: 18, fontWeight: '600' },
  trackArtist: { fontSize: 14, color: '#666', marginTop: 2 },
  meta: { fontSize: 12, color: '#999', marginTop: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
  },
  label: { fontSize: 13, fontWeight: '500', marginRight: 4, minWidth: 80 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 14,
    backgroundColor: '#e8e8e8',
    fontSize: 13,
    overflow: 'hidden',
  },
  chipActive: { backgroundColor: '#007AFF', color: '#fff' },
  link: { color: '#007AFF', fontSize: 13, marginLeft: 8 },
  mono: { fontSize: 12, fontVariant: ['tabular-nums'] },
  code: {
    fontSize: 11,
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    backgroundColor: '#f0f0f0',
    padding: 8,
    borderRadius: 6,
    marginTop: 8,
  },
  section: {
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 10,
    color: '#333',
  },
  queueRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#eee',
  },
  queueItem: { flex: 1, fontSize: 13 },
  queueItemActive: { fontWeight: '700', color: '#007AFF' },
  progressTrack: {
    height: 6,
    backgroundColor: '#e0e0e0',
    borderRadius: 3,
    marginBottom: 8,
    overflow: 'hidden',
  },
  progressBuffered: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#c8c8c8',
    borderRadius: 3,
  },
  progressFill: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#007AFF',
    borderRadius: 3,
  },
  logRow: {
    flexDirection: 'row',
    paddingVertical: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#eee',
  },
  logTime: { fontSize: 10, color: '#999', width: 65 },
  logName: { fontSize: 10, fontWeight: '600', width: 100 },
  logData: { fontSize: 10, color: '#666', flex: 1 },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
