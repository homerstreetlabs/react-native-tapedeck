// AirPlayRoutePickerViewManager.mm
//
// Paper-compatible RN view manager around `AVRoutePickerView`.
// Registered with the JS layer as `PodTrackPlayerAirPlayRoutePicker`.

#import "AirPlayRoutePickerViewManager.h"
#import <React/RCTUIManager.h>
#import <React/RCTBridge.h>

#if __has_include("react_native_track_player-Swift.h")
#import "react_native_track_player-Swift.h"
#else
#import "react_native_track_player/react_native_track_player-Swift.h"
#endif

@implementation PodTrackPlayerAirPlayRoutePickerViewManager

RCT_EXPORT_MODULE(PodTrackPlayerAirPlayRoutePicker)

- (UIView *)view
{
  return [[PodTrackPlayerAirPlayRoutePickerView alloc] initWithFrame:CGRectZero];
}

RCT_CUSTOM_VIEW_PROPERTY(tintColor, UIColor, PodTrackPlayerAirPlayRoutePickerView)
{
  UIColor *color = json ? [RCTConvert UIColor:json] : nil;
  [view setTintColor:color];
}

RCT_CUSTOM_VIEW_PROPERTY(activeTintColor, UIColor, PodTrackPlayerAirPlayRoutePickerView)
{
  UIColor *color = json ? [RCTConvert UIColor:json] : nil;
  [view setActiveTintColor:color];
}

RCT_CUSTOM_VIEW_PROPERTY(prioritizesVideoDevices, BOOL, PodTrackPlayerAirPlayRoutePickerView)
{
  BOOL value = json ? [RCTConvert BOOL:json] : NO;
  [view setPrioritizesVideoDevices:value];
}

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

@end
