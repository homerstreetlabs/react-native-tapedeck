import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  CastButton,
  Event,
  type CastDevice,
  type CastState,
} from '@anojht/react-native-audio-player';

/**
 * Cast (Chromecast) demo panel.
 *
 * Shows the native `<CastButton/>`, the current `castGetState()`, and any
 * device the SDK reports. Use a Cast-enabled debug build to actually see
 * receivers:
 *
 *   ./gradlew :example:assembleDebug -Preact_native_audio_player_enable_cast=true
 */
export const CastPanel: React.FC = () => {
  const [state, setState] = useState<CastState>('no-devices');
  const [devices, setDevices] = useState<CastDevice[]>([]);

  const refresh = useCallback(async () => {
    const [s, d] = await Promise.all([
      TrackPlayer.castGetState(),
      TrackPlayer.castGetDevices(),
    ]);
    setState(s);
    setDevices(d);
  }, []);

  useEffect(() => {
    refresh().catch(() => {});
    const stateSub = TrackPlayer.addEventListener(
      Event.CastStateChanged,
      (e: { state: CastState }) => {
        setState(e.state);
        refresh().catch(() => {});
      }
    );
    const connectedSub = TrackPlayer.addEventListener(
      Event.CastDeviceConnected,
      () => {
        refresh().catch(() => {});
      }
    );
    const disconnectedSub = TrackPlayer.addEventListener(
      Event.CastDeviceDisconnected,
      () => {
        refresh().catch(() => {});
      }
    );
    return () => {
      stateSub.remove();
      connectedSub.remove();
      disconnectedSub.remove();
    };
  }, [refresh]);

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Text style={styles.label}>Cast state: {state}</Text>
        <CastButton tintColor="#FFFFFF" size={28} style={styles.button} />
      </View>
      {devices.length > 0 ? (
        devices.map((d) => (
          <Text key={d.id} style={styles.device}>
            {d.name}
            {d.modelName ? ` (${d.modelName})` : ''}
          </Text>
        ))
      ) : (
        <Text style={styles.device}>No Cast devices visible</Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {
    color: '#FFFFFF',
    fontSize: 14,
  },
  button: {
    width: 28,
    height: 28,
  },
  device: {
    color: '#BBBBBB',
    fontSize: 12,
    marginTop: 4,
  },
});
