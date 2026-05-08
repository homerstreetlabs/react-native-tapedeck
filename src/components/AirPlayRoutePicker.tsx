import { type FC } from 'react';
import { StyleSheet, View, type ViewProps } from 'react-native';

/**
 * Props accepted by `AirPlayRoutePicker`.
 *
 * On Android and web these props are ignored — the component renders a hidden
 * `<View />`. They are forwarded to the underlying `AVRoutePickerView` on iOS.
 */
export interface AirPlayRoutePickerProps extends ViewProps {
  /**
   * Tint color used for the AirPlay icon when no AirPlay route is active.
   *
   * iOS only. Forwarded to `AVRoutePickerView.tintColor`.
   */
  tintColor?: string;
  /**
   * Tint color used for the AirPlay icon while a non-local route is active.
   *
   * iOS only. Forwarded to `AVRoutePickerView.activeTintColor`.
   */
  activeTintColor?: string;
  /**
   * Whether the picker should give priority to video-capable routes.
   *
   * iOS only. Forwarded to `AVRoutePickerView.prioritizesVideoDevices`.
   * Defaults to `false`.
   */
  prioritizesVideoDevices?: boolean;
}

/**
 * Cross-platform fallback for `AirPlayRoutePicker`.
 *
 * Renders a hidden no-op `<View />` on Android and web. The real iOS
 * implementation lives in `AirPlayRoutePicker.ios.tsx` and wraps
 * `AVRoutePickerView`.
 */
export const AirPlayRoutePicker: FC<AirPlayRoutePickerProps> = ({
  style,
  // The remaining props are intentionally not destructured into named
  // variables — they are not meaningful on Android/web. We still spread
  // ViewProps that React Native understands so callers can attach
  // `testID`, accessibility props, etc. without surprises.
  tintColor: _tintColor,
  activeTintColor: _activeTintColor,
  prioritizesVideoDevices: _prioritizesVideoDevices,
  ...rest
}) => {
  return <View {...rest} style={[hiddenStyles.hidden, style]} />;
};

const hiddenStyles = StyleSheet.create({
  hidden: { display: 'none' },
});
