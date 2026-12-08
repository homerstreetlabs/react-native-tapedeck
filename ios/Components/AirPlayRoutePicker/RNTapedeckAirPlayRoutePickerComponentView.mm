// RNTapedeckAirPlayRoutePickerComponentView.mm
//
// Fabric `RCTViewComponentView` subclass that wraps `AVRoutePickerView`
// (iOS 11+). Mirror of the Paper-era `AirPlayRoutePickerViewManager.mm`,
// which is preserved verbatim under `#if !RCT_NEW_ARCH_ENABLED` for
// old-arch consumers.
//
// The component name (`RNTapedeckAirPlayRoutePicker`) and the prop
// surface (`tintColor`, `activeTintColor`, `prioritizesVideoDevices`)
// match the codegen spec at
// `src/components/AirPlayRoutePickerNativeComponent.ts`.

#ifdef RCT_NEW_ARCH_ENABLED

#import "RNTapedeckAirPlayRoutePickerComponentView.h"

#import <AVKit/AVKit.h>
#import <React/RCTConversions.h>

#import <react/renderer/components/TrackPlayerSpec/ComponentDescriptors.h>
#import <react/renderer/components/TrackPlayerSpec/EventEmitters.h>
#import <react/renderer/components/TrackPlayerSpec/Props.h>
#import <react/renderer/components/TrackPlayerSpec/RCTComponentViewHelpers.h>

#import "RCTFabricComponentsPlugins.h"

using namespace facebook::react;

@interface RNTapedeckAirPlayRoutePickerComponentView () <RCTRNTapedeckAirPlayRoutePickerViewProtocol>
@end

@implementation RNTapedeckAirPlayRoutePickerComponentView {
  AVRoutePickerView *_routePickerView;
}

#pragma mark - RCTComponentViewProtocol

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<RNTapedeckAirPlayRoutePickerComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const RNTapedeckAirPlayRoutePickerProps>();
    _props = defaultProps;

    if (@available(iOS 11.0, *)) {
      _routePickerView = [[AVRoutePickerView alloc] initWithFrame:self.bounds];
    } else {
      // Pre-iOS 11 fallback: construct an empty wrapper that renders
      // nothing. The minimum deployment target on RN apps using this
      // library is well above iOS 11, so this branch is defensive.
      _routePickerView = [AVRoutePickerView new];
    }
    // `contentView` is nil until it is assigned. Fabric adds the content
    // view and sizes it to the component on layout.
    self.contentView = _routePickerView;
  }
  return self;
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
  const auto &oldViewProps = static_cast<const RNTapedeckAirPlayRoutePickerProps &>(*_props);
  const auto &newViewProps = static_cast<const RNTapedeckAirPlayRoutePickerProps &>(*props);

  if (oldViewProps.tintColor != newViewProps.tintColor) {
    _routePickerView.tintColor = RCTUIColorFromSharedColor(newViewProps.tintColor);
  }

  if (oldViewProps.activeTintColor != newViewProps.activeTintColor) {
    if (@available(iOS 11.0, *)) {
      _routePickerView.activeTintColor = RCTUIColorFromSharedColor(newViewProps.activeTintColor);
    }
  }

  if (oldViewProps.prioritizesVideoDevices != newViewProps.prioritizesVideoDevices) {
    if (@available(iOS 13.0, *)) {
      _routePickerView.prioritizesVideoDevices = newViewProps.prioritizesVideoDevices;
    }
  }

  [super updateProps:props oldProps:oldProps];
}

@end

Class<RCTComponentViewProtocol> RNTapedeckAirPlayRoutePickerCls(void)
{
  return RNTapedeckAirPlayRoutePickerComponentView.class;
}

#endif // RCT_NEW_ARCH_ENABLED
