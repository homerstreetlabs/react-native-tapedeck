// RNAudioPlayerCarPlaySceneDelegate.h
//
// CarPlay audio scene delegate (D2a). Conforms to
// `CPTemplateApplicationSceneDelegate`. The host app references this class
// by name in its Info.plist via the
// `CPTemplateApplicationSceneSessionRoleApplication` scene
// configuration — see `docs/integration/carplay.md`.
//
// Entitlement guard: this class imports CarPlay.framework, which is public.
// However, UIKit will only ever instantiate it (and dispatch
// `templateApplicationScene:didConnectInterfaceController:`) when the host
// app's entitlement file declares `com.apple.developer.carplay-audio = true`.
// Non-entitled builds compile and link cleanly; the class is dead code at
// runtime.

#import <CarPlay/CarPlay.h>
#import <UIKit/UIKit.h>

#import "RNAudioPlayerCarPlayBridge.h"

NS_ASSUME_NONNULL_BEGIN

API_AVAILABLE(ios(13.0))
@interface RNAudioPlayerCarPlaySceneDelegate : UIResponder <CPTemplateApplicationSceneDelegate, RNAudioPlayerCarPlaySceneHandle>
@end

NS_ASSUME_NONNULL_END
