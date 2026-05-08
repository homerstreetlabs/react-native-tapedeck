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

#if RNAP_CAST_ENABLED

#import <React/RCTViewManager.h>

@interface RNTPCastButtonViewManager : RCTViewManager
@end

#endif
