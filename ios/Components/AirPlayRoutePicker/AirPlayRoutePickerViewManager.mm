// AirPlayRoutePickerViewManager.mm
//
// Paper-compatible RN view manager around `AVRoutePickerView`.
// Registered with the JS layer as `RNTapedeckAirPlayRoutePicker`.
//
// Modified 2026-05-09 for react-native-tapedeck: gate behind
// `!RCT_NEW_ARCH_ENABLED` so the Fabric `RCTViewComponentView`
// subclass at `RNTapedeckAirPlayRoutePickerComponentView` owns the
// component name on the new architecture (A.1.b). The Swift
// `AirPlayRoutePickerView` UIKit wrapper is shared across both
// architectures via the bridging header and is unchanged.

#ifndef RCT_NEW_ARCH_ENABLED

#import "AirPlayRoutePickerViewManager.h"
#import <React/RCTUIManager.h>
#import <React/RCTBridge.h>

#if __has_include("react_native_tapedeck-Swift.h")
#import "react_native_tapedeck-Swift.h"
#else
#import "react_native_tapedeck/react_native_tapedeck-Swift.h"
#endif

@implementation RNTapedeckAirPlayRoutePickerViewManager

RCT_EXPORT_MODULE(RNTapedeckAirPlayRoutePicker)

- (UIView *)view
{
  return [[RNTapedeckAirPlayRoutePickerView alloc] initWithFrame:CGRectZero];
}

RCT_CUSTOM_VIEW_PROPERTY(tintColor, UIColor, RNTapedeckAirPlayRoutePickerView)
{
  UIColor *color = json ? [RCTConvert UIColor:json] : nil;
  [view setTintColor:color];
}

RCT_CUSTOM_VIEW_PROPERTY(activeTintColor, UIColor, RNTapedeckAirPlayRoutePickerView)
{
  UIColor *color = json ? [RCTConvert UIColor:json] : nil;
  [view setActiveTintColor:color];
}

RCT_CUSTOM_VIEW_PROPERTY(prioritizesVideoDevices, BOOL, RNTapedeckAirPlayRoutePickerView)
{
  BOOL value = json ? [RCTConvert BOOL:json] : NO;
  [view setPrioritizesVideoDevices:value];
}

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

@end

#endif // !RCT_NEW_ARCH_ENABLED
