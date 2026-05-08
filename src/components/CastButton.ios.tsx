import React from 'react';
import {
  Platform,
  StyleSheet,
  UIManager,
  View,
  requireNativeComponent,
} from 'react-native';

import type { CastButtonProps } from './CastButton';

export type { CastButtonProps } from './CastButton';

const styles = StyleSheet.create({
  hidden: { display: 'none' },
});

const VIEW_NAME = 'RNTPCastButton';

// requireNativeComponent throws if the view manager isn't registered.
// That happens when the host app didn't include the `Cast` subspec, so
// `RNTPCastButtonViewManager` was compiled out. We probe UIManager first
// and fall back to an invisible <View/> in that case — same shape as the
// Android branch.
const hasNativeView =
  Platform.OS === 'ios' &&
  // hasViewManagerConfig only exists on RN >= 0.66; guard defensively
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
 * Wraps `GCKUICastButton` from the Google Cast SDK on iOS. When the host
 * app didn't include the `react-native-audio-player/Cast` Pod subspec,
 * `RNTPCastButtonViewManager` is absent at runtime and we render an
 * invisible placeholder — apps can mount the same JSX on every platform
 * without conditional rendering.
 */
export const CastButton: React.ComponentType<CastButtonProps> = (props) => {
  if (!NativeCastButton) {
    const { style, ...rest } = props;
    return <View {...rest} style={[styles.hidden, style]} />;
  }
  return <NativeCastButton {...props} />;
};

export default CastButton;
