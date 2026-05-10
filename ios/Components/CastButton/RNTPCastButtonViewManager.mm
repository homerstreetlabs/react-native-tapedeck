// RNTPCastButtonViewManager.mm
//
// Wraps `GCKUICastButton` for React Native. Exposes `tintColor` (UIColor)
// and `size` (points) props matching the Android view manager's surface.
//
// Modified 2026-05-09 for react-native-audio-player: gate behind
// `!RCT_NEW_ARCH_ENABLED` so the Fabric `RCTViewComponentView`
// subclass at `RNTPCastButtonComponentView` owns the component name
// on the new architecture (A.1.b).

#if RNAP_CAST_ENABLED && !defined(RCT_NEW_ARCH_ENABLED)

#import "RNTPCastButtonViewManager.h"

#import <GoogleCast/GoogleCast.h>
#import <React/RCTConvert.h>
#import <UIKit/UIKit.h>

@interface RNTPCastButtonContainer : UIView
@property (nonatomic, strong) GCKUICastButton *button;
@property (nonatomic, assign) CGFloat preferredSize;
@end

@implementation RNTPCastButtonContainer

- (instancetype)initWithFrame:(CGRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    _preferredSize = 24.0;
    _button = [[GCKUICastButton alloc] initWithFrame:self.bounds];
    _button.tintColor = [UIColor whiteColor];
    _button.translatesAutoresizingMaskIntoConstraints = NO;
    [self addSubview:_button];
    [NSLayoutConstraint activateConstraints:@[
      [_button.centerXAnchor constraintEqualToAnchor:self.centerXAnchor],
      [_button.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
      [_button.widthAnchor constraintEqualToConstant:_preferredSize],
      [_button.heightAnchor constraintEqualToConstant:_preferredSize],
    ]];
  }
  return self;
}

- (void)updateButtonSize:(CGFloat)size {
  _preferredSize = size;
  for (NSLayoutConstraint *c in self.button.constraints) {
    if (c.firstAttribute == NSLayoutAttributeWidth || c.firstAttribute == NSLayoutAttributeHeight) {
      c.constant = size;
    }
  }
  [self setNeedsLayout];
}

@end

@implementation RNTPCastButtonViewManager

RCT_EXPORT_MODULE(RNTPCastButton)

- (UIView *)view {
  return [[RNTPCastButtonContainer alloc] initWithFrame:CGRectZero];
}

RCT_CUSTOM_VIEW_PROPERTY(tintColor, UIColor, RNTPCastButtonContainer) {
  UIColor *color = [RCTConvert UIColor:json] ?: [UIColor whiteColor];
  view.button.tintColor = color;
}

RCT_CUSTOM_VIEW_PROPERTY(size, CGFloat, RNTPCastButtonContainer) {
  CGFloat size = json != nil ? [RCTConvert CGFloat:json] : 24.0;
  if (size <= 0) size = 24.0;
  [view updateButtonSize:size];
}

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

@end

#endif // RNAP_CAST_ENABLED && !RCT_NEW_ARCH_ENABLED
