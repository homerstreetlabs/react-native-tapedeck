import React from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

/**
 * Props for {@link CastButton}.
 *
 * On Android the underlying `MediaRouteButton` is tinted via `tintColor`.
 * On iOS the underlying `GCKUICastButton` is tinted via `tintColor` when
 * the `Cast` Pod subspec is included; otherwise the component renders an
 * invisible placeholder. Web is always a no-op.
 */
export interface CastButtonProps extends ViewProps {
  /** Tint applied to the cast icon (Android + iOS). */
  tintColor?: string;
  /** Size of the cast icon in points/dp (default 24). */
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
