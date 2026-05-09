// AirPlayRoutePickerViewManager.mm
//
// Paper-compatible RN view manager around `AVRoutePickerView`.
// Registered with the JS layer as `RNAudioPlayerAirPlayRoutePicker`.
//
// Modified 2026-05-09 for react-native-audio-player: gate behind
// `!RCT_NEW_ARCH_ENABLED` so the Fabric `RCTViewComponentView`
// subclass at `RNAudioPlayerAirPlayRoutePickerComponentView` owns the
// component name on the new architecture (A.1.b). The Swift
// `AirPlayRoutePickerView` UIKit wrapper is shared across both
// architectures via the bridging header and is unchanged.

#ifndef RCT_NEW_ARCH_ENABLED

#import "AirPlayRoutePickerViewManager.h"
#import <React/RCTUIManager.h>
#import <React/RCTBridge.h>

#if __has_include("react_native_audio_player-Swift.h")
#import "react_native_audio_player-Swift.h"
#else
#import "react_native_audio_player/react_native_audio_player-Swift.h"
#endif

@implementation RNAudioPlayerAirPlayRoutePickerViewManager

RCT_EXPORT_MODULE(RNAudioPlayerAirPlayRoutePicker)

- (UIView *)view
{
  return [[RNAudioPlayerAirPlayRoutePickerView alloc] initWithFrame:CGRectZero];
}

RCT_CUSTOM_VIEW_PROPERTY(tintColor, UIColor, RNAudioPlayerAirPlayRoutePickerView)
{
  UIColor *color = json ? [RCTConvert UIColor:json] : nil;
  [view setTintColor:color];
}

RCT_CUSTOM_VIEW_PROPERTY(activeTintColor, UIColor, RNAudioPlayerAirPlayRoutePickerView)
{
  UIColor *color = json ? [RCTConvert UIColor:json] : nil;
  [view setActiveTintColor:color];
}

RCT_CUSTOM_VIEW_PROPERTY(prioritizesVideoDevices, BOOL, RNAudioPlayerAirPlayRoutePickerView)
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
