// Modified 2026-05-09 for react-native-audio-player: switch from
// `requireNativeComponent` (Paper) to `codegenNativeComponent` (Fabric)
// for the iOS `<CastButton/>` view (A.1.b). The Fabric component
// (`RNTPCastButtonComponentView`) and the legacy `RCTViewManager`
// (`RNTPCastButtonViewManager`) are both gated behind the
// `RNAP_CAST_ENABLED` preprocessor flag set by the `Cast` Pod subspec —
// so when the host app skips the subspec the native side is absent
// entirely and we fall back to a hidden `<View/>`.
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

export type { CastButtonProps } from './CastButton';

const styles = StyleSheet.create({
  hidden: { display: 'none' },
});

const VIEW_NAME = 'RNTPCastButton';

// `codegenNativeComponent` always returns a usable `HostComponent`, but
// rendering it without a corresponding native registration produces an
// `UnimplementedComponentView` warning in dev. We probe `UIManager`
// first — the bridgeless impl forwards `hasViewManagerConfig` to the
// Fabric component registry (`unstable_hasComponent`), so this check is
// correct under both old and new arch — and fall back to an invisible
// `<View/>` when Cast is disabled.
const hasNativeView =
  Platform.OS === 'ios' &&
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
 * Wraps `GCKUICastButton` from the Google Cast SDK on iOS. When the host
 * app didn't include the `react-native-audio-player/Cast` Pod subspec,
 * the Fabric `RCTViewComponentView` subclass is compiled out and we
 * render an invisible placeholder — apps can mount the same JSX on
 * every platform without conditional rendering.
 */
export const CastButton: React.ComponentType<CastButtonProps> = (props) => {
  if (!NativeCastButton) {
    const { style, ...rest } = props;
    return <View {...rest} style={[styles.hidden, style]} />;
  }
  // `CastButtonProps` is a structural subset of `CastButtonNativeProps`
  // (matching `tintColor` and `size`), so the native component accepts
  // them directly.
  return <NativeCastButton {...props} />;
};

export default CastButton;
