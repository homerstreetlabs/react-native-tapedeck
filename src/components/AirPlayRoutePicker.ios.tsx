// Modified 2026-05-09 for react-native-audio-player: switch from
// `requireNativeComponent` (Paper) to `codegenNativeComponent` (Fabric)
// for the iOS `<AirPlayRoutePicker/>` view (A.1.b). The native side
// registers an `RCTViewComponentView` subclass under new arch and keeps
// the legacy `RCTViewManager` subclass for old-arch fallback; the two
// share the component name `RNAudioPlayerAirPlayRoutePicker` so this JS
// shim works on both architectures.
import { type FC } from 'react';

import type { AirPlayRoutePickerProps } from './AirPlayRoutePicker';
import NativeAirPlayRoutePicker from './AirPlayRoutePickerNativeComponent';

export type { AirPlayRoutePickerProps } from './AirPlayRoutePicker';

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
  // Fabric handles `ColorValue` (string/number/processed object) at the
  // native side via the codegen-emitted `Props` struct, so the JS-side
  // `processColor` shim that the Paper version needed is gone — Fabric
  // accepts the raw `string` and converts it to `UIColor` internally.
  return (
    <NativeAirPlayRoutePicker
      {...rest}
      tintColor={tintColor}
      activeTintColor={activeTintColor}
      prioritizesVideoDevices={prioritizesVideoDevices}
    />
  );
};
