import React from 'react';
import {
  Platform,
  StyleSheet,
  UIManager,
  View,
  requireNativeComponent,
} from 'react-native';

import type { CastButtonProps } from './CastButton';

const styles = StyleSheet.create({
  hidden: { display: 'none' },
});

export type { CastButtonProps } from './CastButton';

const VIEW_NAME = 'RNTPCastButton';

// requireNativeComponent throws if the view manager isn't registered. That
// happens when Cast support is gated off (Gradle prop `react_native_audio_
// player_enable_cast` is false) or stripped at build time. We probe
// UIManager first and fall back to a no-op <View/> so apps keep working.
const hasNativeView =
  Platform.OS === 'android' &&
  // hasViewManagerConfig only exists on RN >= 0.66; guard defensively
  // (UIManager itself is always present on native).
  typeof (
    UIManager as unknown as {
      hasViewManagerConfig?: (name: string) => boolean;
    }
  ).hasViewManagerConfig === 'function' &&
  (
    UIManager as unknown as {
      hasViewManagerConfig: (name: string) => boolean;
    }
  ).hasViewManagerConfig(VIEW_NAME);

const NativeCastButton: React.ComponentType<CastButtonProps> | null =
  hasNativeView
    ? (requireNativeComponent<CastButtonProps>(
        VIEW_NAME
      ) as React.ComponentType<CastButtonProps> | null)
    : null;

/**
 * Wraps the Cast framework's `MediaRouteButton` on Android. When Cast is
 * disabled at build time or the SDK fails to load at runtime, renders an
 * invisible placeholder so the app does not crash.
 */
export const CastButton: React.ComponentType<CastButtonProps> = (props) => {
  if (!NativeCastButton) {
    const { style, ...rest } = props;
    return <View {...rest} style={[styles.hidden, style]} />;
  }
  return <NativeCastButton {...props} />;
};

export default CastButton;
