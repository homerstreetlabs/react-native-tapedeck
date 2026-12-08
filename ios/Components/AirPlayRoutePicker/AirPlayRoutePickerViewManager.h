// AirPlayRoutePickerViewManager.h
//
// React Native view manager that exposes `AVRoutePickerView` to JS as
// the `RNTapedeckAirPlayRoutePicker` native component on the legacy
// (Paper) architecture.
//
// Modified 2026-05-09 for react-native-tapedeck: gate behind
// `!RCT_NEW_ARCH_ENABLED` so the Fabric `RCTViewComponentView`
// subclass at `RNTapedeckAirPlayRoutePickerComponentView` owns the
// component name on the new architecture (A.1.b).

#ifndef RCT_NEW_ARCH_ENABLED

#import <React/RCTViewManager.h>

@interface RNTapedeckAirPlayRoutePickerViewManager : RCTViewManager

@end

#endif // !RCT_NEW_ARCH_ENABLED
