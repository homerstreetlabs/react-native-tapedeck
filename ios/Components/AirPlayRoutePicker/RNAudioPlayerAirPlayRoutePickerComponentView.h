// RNAudioPlayerAirPlayRoutePickerComponentView.h
//
// Fabric `RCTViewComponentView` subclass for `<AirPlayRoutePicker/>` (A.1.b).
// Compiled only under New Architecture; the legacy `RCTViewManager`
// subclass at `AirPlayRoutePickerViewManager.{h,mm}` remains in the build
// as a fallback for old-arch consumers.

#ifdef RCT_NEW_ARCH_ENABLED

#import <React/RCTViewComponentView.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface RNAudioPlayerAirPlayRoutePickerComponentView : RCTViewComponentView
@end

NS_ASSUME_NONNULL_END

#endif // RCT_NEW_ARCH_ENABLED
