// Codegen spec for the iOS-only `<AirPlayRoutePicker/>` Fabric component
// (A.1.b — Fabric-native view components). React Native's codegen reads
// this file at build time and emits the `RNTapedeckAirPlayRoutePicker`
// `ComponentDescriptor` and `Props` struct on iOS, plus the `ShadowNode`
// shell on Android (we register a no-op view manager there since AirPlay
// is iOS-only).
//
// Public TS API is unchanged — see `AirPlayRoutePicker.tsx` /
// `AirPlayRoutePicker.ios.tsx` for the consumer-facing component.
//
// `WithDefault` is a codegen marker type (defaults render into the native
// Props struct).
import {
  codegenNativeComponent,
  type CodegenTypes,
  type ColorValue,
  type HostComponent,
  type ViewProps,
} from 'react-native';

export interface NativeProps extends ViewProps {
  /**
   * Tint color used for the AirPlay icon when no AirPlay route is active.
   * Forwarded to `AVRoutePickerView.tintColor`.
   */
  tintColor?: ColorValue;
  /**
   * Tint color used for the AirPlay icon while a non-local route is active.
   * Forwarded to `AVRoutePickerView.activeTintColor`.
   */
  activeTintColor?: ColorValue;
  /**
   * Whether the picker should give priority to video-capable routes.
   * Forwarded to `AVRoutePickerView.prioritizesVideoDevices`. Defaults to
   * `false`.
   */
  prioritizesVideoDevices?: CodegenTypes.WithDefault<boolean, false>;
}

// AirPlay is iOS-only. The cross-platform JS shim
// (`AirPlayRoutePicker.tsx`) renders a hidden `<View/>` on Android/web
// and never references this native component on those platforms, so
// excluding Android from codegen is safe and keeps the Android build
// from emitting a no-op `ViewManager` for a component that nothing ever
// instantiates.
export default codegenNativeComponent<NativeProps>(
  'RNTapedeckAirPlayRoutePicker',
  {
    excludedPlatforms: ['android'],
  }
) as HostComponent<NativeProps>;
