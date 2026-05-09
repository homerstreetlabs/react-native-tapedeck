// Codegen spec for `<CastButton/>` (A.1.b — Fabric-native view
// components). Replaces the prior `requireNativeComponent('RNTPCastButton')`
// lookup. React Native's codegen reads this file at build time and emits
// the `RNTPCastButton` `ComponentDescriptor` and `Props` struct on iOS
// and the `ShadowNode` / Java prop typing on Android.
//
// Public TS API is unchanged — see `CastButton.tsx` /
// `CastButton.ios.tsx` / `CastButton.android.tsx` for the consumer-facing
// component.
//
// Cast is opt-in:
//   - iOS:  `Cast` Pod subspec (`react-native-audio-player/Cast`).
//   - Android: Gradle property `react_native_audio_player_enable_cast=true`.
// When Cast is disabled, the native side either skips registering the
// component entirely (Android) or compiles out the `RCTViewComponentView`
// subclass (iOS). The JS-side wrappers detect the missing component and
// fall back to a hidden `<View/>` so consumer apps never crash.
import type { ColorValue, HostComponent, ViewProps } from 'react-native';
// `codegenNativeComponent` is the Fabric replacement for
// `requireNativeComponent`. Codegen requires the deep import path.
// eslint-disable-next-line @react-native/no-deep-imports
import codegenNativeComponent from 'react-native/Libraries/Utilities/codegenNativeComponent';
// `Int32` and `WithDefault` are codegen marker types — they tell the
// generator that `size` should be emitted as a native `int32_t` /
// `int` with a default of 24 dp/pt to match the legacy view manager.
import type {
  Int32,
  WithDefault,
} from 'react-native/Libraries/Types/CodegenTypes';

export interface NativeProps extends ViewProps {
  /** Tint applied to the cast icon. Forwarded to the underlying view. */
  tintColor?: ColorValue;
  /** Size of the cast icon in points/dp. Defaults to 24. */
  size?: WithDefault<Int32, 24>;
}

export default codegenNativeComponent<NativeProps>(
  'RNTPCastButton'
) as HostComponent<NativeProps>;
