import { type FC } from 'react';
import {
  processColor,
  requireNativeComponent,
  type ProcessedColorValue,
  type ViewProps,
} from 'react-native';

import type { AirPlayRoutePickerProps } from './AirPlayRoutePicker';

export type { AirPlayRoutePickerProps } from './AirPlayRoutePicker';

interface NativeAirPlayRoutePickerProps extends ViewProps {
  tintColor?: ProcessedColorValue | null;
  activeTintColor?: ProcessedColorValue | null;
  prioritizesVideoDevices?: boolean;
}

// `requireNativeComponent` works for both Paper and the legacy interop layer
// in the New Architecture. The native side registers the view with the same
// name in `AirPlayRoutePickerViewManager`.
const NativeAirPlayRoutePicker =
  requireNativeComponent<NativeAirPlayRoutePickerProps>(
    'PodTrackPlayerAirPlayRoutePicker'
  );

/**
 * iOS-only implementation of `AirPlayRoutePicker`.
 *
 * Wraps `AVRoutePickerView` (iOS 11+) and forwards `tintColor`,
 * `activeTintColor`, and `prioritizesVideoDevices` to the underlying view.
 *
 * The component renders nothing visible until iOS lays it out — it draws the
 * standard system AirPlay glyph and presents the system route picker sheet
 * when tapped.
 */
export const AirPlayRoutePicker: FC<AirPlayRoutePickerProps> = ({
  tintColor,
  activeTintColor,
  prioritizesVideoDevices,
  ...rest
}) => {
  return (
    <NativeAirPlayRoutePicker
      {...rest}
      tintColor={tintColor != null ? processColor(tintColor) : undefined}
      activeTintColor={
        activeTintColor != null ? processColor(activeTintColor) : undefined
      }
      prioritizesVideoDevices={prioritizesVideoDevices}
    />
  );
};
