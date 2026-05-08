import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

/**
 * Props for {@link CastButton}.
 *
 * On Android the underlying `MediaRouteButton` is tinted via
 * `tintColor`. iOS / web ignore color props until feature C3 wires up the
 * iOS implementation.
 */
export interface CastButtonProps extends ViewProps {
  /** Tint applied to the cast icon (Android). */
  tintColor?: string;
  /** Pixel size of the cast icon (Android, default 24). */
  size?: number;
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
});

/**
 * Default fallback (web + any platform without a `.android` / `.ios`
 * specialization). Renders nothing visible. The Android and iOS variants
 * live in `CastButton.android.tsx` and `CastButton.ios.tsx`.
 */
export const CastButton: React.ComponentType<CastButtonProps> = (props) => {
  const { style, ...rest } = props;
  return <View {...rest} style={[styles.hidden, style]} />;
};

export default CastButton;
