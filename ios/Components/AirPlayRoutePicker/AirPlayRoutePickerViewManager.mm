// AirPlayRoutePickerViewManager.mm
//
// Paper-compatible RN view manager around `AVRoutePickerView`.
// Registered with the JS layer as `RNAudioPlayerAirPlayRoutePicker`.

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
