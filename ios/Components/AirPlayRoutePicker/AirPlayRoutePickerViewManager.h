// AirPlayRoutePickerViewManager.h
//
// React Native view manager that exposes `AVRoutePickerView` to JS as
// the `RNAudioPlayerAirPlayRoutePicker` native component on the legacy
// (Paper) architecture.
//
// Modified 2026-05-09 for react-native-audio-player: gate behind
// `!RCT_NEW_ARCH_ENABLED` so the Fabric `RCTViewComponentView`
// subclass at `RNAudioPlayerAirPlayRoutePickerComponentView` owns the
// component name on the new architecture (A.1.b).

#ifndef RCT_NEW_ARCH_ENABLED

#import <React/RCTViewManager.h>

@interface RNAudioPlayerAirPlayRoutePickerViewManager : RCTViewManager

@end

#endif // !RCT_NEW_ARCH_ENABLED
