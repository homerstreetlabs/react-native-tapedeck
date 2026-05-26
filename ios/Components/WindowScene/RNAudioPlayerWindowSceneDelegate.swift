import UIKit

/// Window-scene delegate that bridges the legacy UIWindow lifecycle
/// (React Native / Expo create the window in
/// `didFinishLaunchingWithOptions`) with the modern UIScene lifecycle
/// (required once `UIApplicationSceneManifest` exists in Info.plist,
/// which CarPlay needs).
///
/// When iOS connects the window scene, this delegate grabs the UIWindow
/// that the app delegate already created and connects it to the
/// UIWindowScene. Without this, the manually-created window never gets
/// associated with a scene and the user sees a black screen.
///
/// Shipped by the library so consumer apps don't have to write their
/// own scene delegate just to enable CarPlay.
@objc(RNAudioPlayerWindowSceneDelegate)
class RNAudioPlayerWindowSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        if let appDelegate = UIApplication.shared.delegate,
           let existingWindow = appDelegate.window ?? nil {
            existingWindow.windowScene = windowScene
            self.window = existingWindow
        }
    }
}
