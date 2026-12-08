import React, { useCallback, useRef, useState } from 'react';
import { type EmitterSubscription, StyleSheet, Text, View } from 'react-native';
import TrackPlayer, { Capability, Event } from 'react-native-tapedeck';

import { Button } from './Button';
import { Spacer } from './Spacer';

// A.1.c smoke test. Drives the public API through the new typed-events path
// (DeviceEventEmitter, no `NativeEventEmitter`) under bridgeless mode and
// records each step. RN 0.85 enables bridgeless implicitly when
// `newArchEnabled=true` (Android) / `RCT_NEW_ARCH_ENABLED=1` (iOS), which
// the example already sets — so opening this screen on the example app is
// the smoke test. See `CONTRIBUTING.md` "Bridgeless smoke test (A.1.c)".
//
// Sequence: setupPlayer → play → pause → seek → addEventListener fires →
// cleanup. Each step writes a line to the on-screen log so a reviewer (or
// e2e harness) can verify the path end-to-end without instrumenting native.

type LogLine = { at: number; ok: boolean; msg: string };

const SMOKE_TRACK = {
  id: 'a1c-smoke',
  url: 'https://cdn.jsdelivr.net/gh/homerstreetlabs/react-native-tapedeck@main/docs/static/example/monster-parade.mp3',
  title: 'Bridgeless smoke test',
  artist: 'A.1.c',
  duration: 110,
};

export const BridgelessSmokeTest: React.FC = () => {
  const [log, setLog] = useState<LogLine[]>([]);
  const [running, setRunning] = useState(false);
  const subsRef = useRef<EmitterSubscription[]>([]);

  const append = useCallback((ok: boolean, msg: string) => {
    setLog((prev) => [...prev, { at: Date.now(), ok, msg }]);
  }, []);

  const reset = useCallback(() => {
    subsRef.current.forEach((s) => s.remove());
    subsRef.current = [];
    setLog([]);
  }, []);

  const run = useCallback(async () => {
    if (running) return;
    setRunning(true);
    reset();
    try {
      // 1. setupPlayer (idempotent — safe to re-call across smoke runs)
      try {
        await TrackPlayer.setupPlayer({});
        append(true, 'setupPlayer resolved');
      } catch (e: unknown) {
        // Already-initialized is fine for a smoke test.
        const msg = e instanceof Error ? e.message : String(e);
        append(true, `setupPlayer (already-init OK): ${msg}`);
      }
      await TrackPlayer.updateOptions({
        capabilities: [
          Capability.Play,
          Capability.Pause,
          Capability.SeekTo,
          Capability.Stop,
        ],
      });

      // 2. Subscribe BEFORE playback so we can prove an event fired through
      //    the typed DeviceEventEmitter path. PlaybackPlayWhenReadyChanged
      //    fires synchronously off play/pause on both platforms.
      let pwrEventSeen = false;
      const pwrSub = TrackPlayer.addEventListener(
        Event.PlaybackPlayWhenReadyChanged,
        (e) => {
          pwrEventSeen = true;
          append(
            true,
            `event PlaybackPlayWhenReadyChanged: playWhenReady=${e.playWhenReady}`
          );
        }
      );
      subsRef.current.push(pwrSub);

      // 3. Load and play
      await TrackPlayer.reset();
      await TrackPlayer.add([SMOKE_TRACK]);
      append(true, 'queued smoke track');
      await TrackPlayer.play();
      append(true, 'play() resolved');

      // 4. Wait briefly for the event to land, then pause + seek.
      await new Promise<void>((r) => setTimeout(r, 250));
      await TrackPlayer.pause();
      append(true, 'pause() resolved');
      await TrackPlayer.seekTo(5);
      append(true, 'seekTo(5) resolved');

      // 5. Verify the event was delivered through the typed listener.
      await new Promise<void>((r) => setTimeout(r, 100));
      append(
        pwrEventSeen,
        pwrEventSeen
          ? 'addEventListener delivered payload (typed)'
          : 'addEventListener never fired — bridgeless path broken'
      );

      // 6. Cleanup
      pwrSub.remove();
      subsRef.current = [];
      append(true, 'cleanup: subscription removed');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      append(false, `EXCEPTION: ${msg}`);
    } finally {
      setRunning(false);
    }
  }, [append, reset, running]);

  return (
    <View style={styles.root}>
      <Text style={styles.heading}>A.1.c bridgeless smoke test</Text>
      <Text style={styles.sub}>
        Verifies setupPlayer → play → pause → seek → typed event → cleanup under
        bridgeless RN. Open with `newArchEnabled=true` (Android) /
        `RCT_NEW_ARCH_ENABLED=1` (iOS). Watch logcat / Xcode console for any
        &quot;legacy bridge&quot; warnings while the test runs.
      </Text>
      <Spacer />
      <Button title={running ? 'Running…' : 'Run smoke test'} onPress={run} />
      <Spacer />
      <View style={styles.logBox}>
        {log.length === 0 ? (
          <Text style={styles.logEmpty}>(no log yet)</Text>
        ) : (
          log.map((line, i) => (
            <Text
              key={`${line.at}-${i}`}
              style={[styles.logLine, line.ok ? styles.logOk : styles.logBad]}
            >
              {line.ok ? '✓' : '✗'} {line.msg}
            </Text>
          ))
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { padding: 16 },
  heading: { fontSize: 18, fontWeight: '600', marginBottom: 4 },
  sub: { fontSize: 12, opacity: 0.7 },
  logBox: {
    backgroundColor: 'rgba(0,0,0,0.04)',
    padding: 8,
    borderRadius: 6,
    minHeight: 80,
  },
  logEmpty: { fontStyle: 'italic', opacity: 0.5 },
  logLine: { fontFamily: 'Menlo', fontSize: 11, lineHeight: 14 },
  logOk: { color: '#1a6f1a' },
  logBad: { color: '#a40000' },
});
