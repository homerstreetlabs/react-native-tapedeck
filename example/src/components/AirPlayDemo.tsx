import React from 'react';
import { Alert, Platform, StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  AirPlayRoutePicker,
} from '@anojht/react-native-audio-player';

import { Button } from './Button';

/**
 * Small AirPlay demo: shows the inline `<AirPlayRoutePicker />` glyph and a
 * button that calls the imperative `presentAirPlayPicker()` API. On Android
 * and web the inline component renders nothing visible and the button surfaces
 * the rejection error from the imperative API.
 */
export const AirPlayDemo: React.FC = () => {
  const onPresentPicker = async () => {
    try {
      await TrackPlayer.presentAirPlayPicker();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      Alert.alert('AirPlay picker', message);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>AirPlay</Text>
      <View style={styles.row}>
        <AirPlayRoutePicker
          style={styles.picker}
          tintColor="#FFD479"
          activeTintColor="#FFD479"
        />
        <Button
          title={
            Platform.OS === 'ios'
              ? 'Present Picker'
              : 'Present Picker (rejects)'
          }
          onPress={onPresentPicker}
          type="secondary"
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    paddingVertical: 8,
    paddingHorizontal: 16,
    alignItems: 'flex-start',
  },
  label: {
    color: 'white',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  picker: {
    width: 44,
    height: 44,
  },
});
