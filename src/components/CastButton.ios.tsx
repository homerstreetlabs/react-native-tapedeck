import React from 'react';
import { StyleSheet, View } from 'react-native';

import type { CastButtonProps } from './CastButton';

export type { CastButtonProps } from './CastButton';

const styles = StyleSheet.create({
  hidden: { display: 'none' },
});

/**
 * iOS stub. Real implementation lands in feature C3 (Chromecast iOS).
 * Renders nothing today so apps can mount the same JSX on both platforms
 * without conditional rendering.
 */
export const CastButton: React.ComponentType<CastButtonProps> = (props) => {
  const { style, ...rest } = props;
  return <View {...rest} style={[styles.hidden, style]} />;
};

export default CastButton;
