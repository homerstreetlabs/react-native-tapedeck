// RNTPCastButtonComponentView.h
//
// Fabric `RCTViewComponentView` subclass for `<CastButton/>` (A.1.b).
// Lives under `ios/Support/` (always compiled, never excluded by the
// `Cast` subspec) so the codegen-generated
// `RCTThirdPartyComponentsProvider.mm`'s `NSClassFromString(...)` lookup
// always resolves — otherwise the dictionary literal in that generated
// file would crash with `nil` value.
//
// The class is always defined under New Architecture; the implementation
// branches inside the `.mm` based on `RNAP_CAST_ENABLED` (set by the
// `Cast` Pod subspec) — see the `.mm` for details. Without the subspec
// the class is a benign empty `RCTViewComponentView` and the JS-side
// `CastButton.ios.tsx` falls back to a hidden `<View/>` after probing
// `UIManager.hasViewManagerConfig`.

#ifdef RCT_NEW_ARCH_ENABLED

#import <React/RCTViewComponentView.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface RNTPCastButtonComponentView : RCTViewComponentView
@end

NS_ASSUME_NONNULL_END

#endif // RCT_NEW_ARCH_ENABLED
