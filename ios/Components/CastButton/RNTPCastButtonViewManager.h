// RNTPCastButtonViewManager.h
//
// Paper-compatible RN view manager for `<CastButton/>` on iOS, wrapping
// `GCKUICastButton` from the Google Cast SDK. Mirror of
// `CastButtonViewManager.kt` on Android.
//
// Compiled only when the consumer app opts into the `Cast` subspec
// (RNAP_CAST_ENABLED defined). When the subspec is absent, the JS-side
// `CastButton.ios.tsx` falls back to an invisible `<View/>` after
// detecting the missing view manager via `UIManager.hasViewManagerConfig`.
//
// Modified 2026-05-09 for react-native-audio-player: gate behind
// `!RCT_NEW_ARCH_ENABLED` so the Fabric `RCTViewComponentView`
// subclass at `RNTPCastButtonComponentView` owns the component name
// on the new architecture (A.1.b).

#if RNAP_CAST_ENABLED && !defined(RCT_NEW_ARCH_ENABLED)

#import <React/RCTViewManager.h>

@interface RNTPCastButtonViewManager : RCTViewManager
@end

#endif
