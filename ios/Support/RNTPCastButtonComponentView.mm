// RNTPCastButtonComponentView.mm
//
// Fabric `RCTViewComponentView` subclass that wraps `GCKUICastButton`
// from the Google Cast SDK. Mirror of the Paper-era
// `RNTPCastButtonViewManager.mm` (which is preserved verbatim under
// `#if !RCT_NEW_ARCH_ENABLED` for old-arch consumers).
//
// The component name (`RNTPCastButton`) and the prop surface
// (`tintColor`, `size`) match the codegen spec at
// `src/components/CastButtonNativeComponent.ts`.
//
// Lives in `ios/Support/` rather than `ios/Components/CastButton/` so
// it is always compiled (the `Cast` subspec excludes
// `ios/Components/CastButton/`). The class symbol is therefore always
// resolvable by the codegen-generated
// `RCTThirdPartyComponentsProvider.mm` via `NSClassFromString(...)`.
//
// Behavior splits at compile time on `RNAP_CAST_ENABLED`:
//   * With the `Cast` subspec: full Google Cast `GCKUICastButton` impl.
//   * Without the subspec: a no-op `RCTViewComponentView` whose presence
//     keeps the registry happy. The JS shim still falls back to a
//     hidden `<View/>` because `UIManager.hasViewManagerConfig` returns
//     false (the codegen registry only populates entries for components
//     actually claimed by a non-stub class).

#ifdef RCT_NEW_ARCH_ENABLED

#import "RNTPCastButtonComponentView.h"

#import <react/renderer/components/TrackPlayerSpec/ComponentDescriptors.h>
#import <react/renderer/components/TrackPlayerSpec/EventEmitters.h>
#import <react/renderer/components/TrackPlayerSpec/Props.h>
#import <react/renderer/components/TrackPlayerSpec/RCTComponentViewHelpers.h>

#import "RCTFabricComponentsPlugins.h"

#ifdef RNAP_CAST_ENABLED
#import <GoogleCast/GoogleCast.h>
#import <React/RCTConversions.h>
#endif

using namespace facebook::react;

@interface RNTPCastButtonComponentView () <RCTRNTPCastButtonViewProtocol>
@end

@implementation RNTPCastButtonComponentView
#ifdef RNAP_CAST_ENABLED
{
  GCKUICastButton *_button;
  NSLayoutConstraint *_widthConstraint;
  NSLayoutConstraint *_heightConstraint;
}
#endif

#pragma mark - RCTComponentViewProtocol

+ (ComponentDescriptorProvider)componentDescriptorProvider
{
  return concreteComponentDescriptorProvider<RNTPCastButtonComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const RNTPCastButtonProps>();
    _props = defaultProps;

#ifndef RNAP_CAST_ENABLED
    // Stub branch — Cast subspec absent. Hide the view so the unused
    // component is invisible and zero-size, matching the JS-side
    // hidden `<View/>` fallback used when Cast is disabled.
    self.hidden = YES;
#endif
#ifdef RNAP_CAST_ENABLED
    // `contentView` is nil until it is assigned, so the button gets its own
    // container. Constraints to `self` would not survive Fabric moving
    // subviews into its container view.
    UIView *container = [[UIView alloc] initWithFrame:self.bounds];
    _button = [[GCKUICastButton alloc] initWithFrame:self.bounds];
    _button.tintColor = [UIColor whiteColor];
    _button.translatesAutoresizingMaskIntoConstraints = NO;
    [container addSubview:_button];

    // Default size matches the Paper view manager (24 pt) and the
    // codegen spec's `WithDefault<Int32, 24>`.
    _widthConstraint = [_button.widthAnchor constraintEqualToConstant:24.0];
    _heightConstraint = [_button.heightAnchor constraintEqualToConstant:24.0];
    [NSLayoutConstraint activateConstraints:@[
      [_button.centerXAnchor constraintEqualToAnchor:container.centerXAnchor],
      [_button.centerYAnchor constraintEqualToAnchor:container.centerYAnchor],
      _widthConstraint,
      _heightConstraint,
    ]];
    self.contentView = container;
#endif // RNAP_CAST_ENABLED
  }
  return self;
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps
{
#ifdef RNAP_CAST_ENABLED
  const auto &oldViewProps = static_cast<const RNTPCastButtonProps &>(*_props);
  const auto &newViewProps = static_cast<const RNTPCastButtonProps &>(*props);

  if (oldViewProps.tintColor != newViewProps.tintColor) {
    UIColor *color = RCTUIColorFromSharedColor(newViewProps.tintColor) ?: [UIColor whiteColor];
    _button.tintColor = color;
  }

  if (oldViewProps.size != newViewProps.size) {
    CGFloat size = newViewProps.size > 0 ? (CGFloat)newViewProps.size : 24.0;
    _widthConstraint.constant = size;
    _heightConstraint.constant = size;
    [self setNeedsLayout];
  }
#endif // RNAP_CAST_ENABLED

  [super updateProps:props oldProps:oldProps];
}

@end

Class<RCTComponentViewProtocol> RNTPCastButtonCls(void)
{
  return RNTPCastButtonComponentView.class;
}

#endif // RCT_NEW_ARCH_ENABLED
