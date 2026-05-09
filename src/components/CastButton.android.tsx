// Modified 2026-05-09 for react-native-audio-player: switch from
// `requireNativeComponent` (Paper) to `codegenNativeComponent` (Fabric)
// for the Android `<CastButton/>` view (A.1.b). The Fabric `ViewManager`
// (`CastButtonViewManager`) is registered conditionally based on the
// `BuildConfig.ENABLE_CAST` flag (set by the Gradle property
// `react_native_audio_player_enable_cast=true`) so when Cast is disabled
// the native side is absent entirely and we fall back to a hidden
// `<View/>`.
import React from 'react';
import {
  Platform,
  StyleSheet,
  UIManager,
  View,
  type HostComponent,
} from 'react-native';

import type { CastButtonProps } from './CastButton';
import NativeCastButtonComponent, {
  type NativeProps as CastButtonNativeProps,
} from './CastButtonNativeComponent';

const styles = StyleSheet.create({
  hidden: { display: 'none' },
});

export type { CastButtonProps } from './CastButton';

const VIEW_NAME = 'RNTPCastButton';

// `codegenNativeComponent` always returns a usable `HostComponent`, but
// rendering it without a corresponding native registration produces an
// `UnimplementedComponentView` warning in dev. We probe `UIManager`
// first — the bridgeless impl forwards `hasViewManagerConfig` to the
// Fabric component registry (`unstable_hasComponent`), so this check is
// correct under both old and new arch — and fall back to an invisible
// `<View/>` when Cast is disabled at build time or the SDK fails to
// load at runtime.
const hasNativeView =
  Platform.OS === 'android' &&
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

const NativeCastButton: HostComponent<CastButtonNativeProps> | null =
  hasNativeView ? NativeCastButtonComponent : null;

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
