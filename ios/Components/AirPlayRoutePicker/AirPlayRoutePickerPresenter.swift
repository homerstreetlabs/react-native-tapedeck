// AirPlayRoutePickerPresenter.swift
//
// Owns the lifecycle of a transient, off-screen `AVRoutePickerView` used
// to programmatically present the system AirPlay picker without requiring
// a developer-rendered `<AirPlayRoutePicker />` component on screen.

import AVKit
import Foundation
import UIKit

@objc(PodTrackPlayerAirPlayRoutePickerPresenter)
public class AirPlayRoutePickerPresenter: NSObject {

    @objc public static let shared = AirPlayRoutePickerPresenter()

    private var hiddenPicker: UIView?

    /// Present the system AirPlay route picker.
    ///
    /// - Returns: `true` if the picker was successfully triggered, `false`
    ///   otherwise (e.g. the underlying private button structure has
    ///   changed in a future iOS release and the workaround no longer
    ///   applies).
    @discardableResult
    @objc public func present() -> Bool {
        guard #available(iOS 11.0, *) else { return false }

        guard let window = AirPlayRoutePickerPresenter.activeKeyWindow() else {
            return false
        }

        // Reuse a single hidden picker across calls so we don't churn
        // attached subviews. AVRoutePickerView must be in the view
        // hierarchy for `sendActions` to do anything.
        let picker: AVRoutePickerView
        if let existing = hiddenPicker as? AVRoutePickerView {
            picker = existing
        } else {
            picker = AVRoutePickerView(frame: CGRect(x: -1000, y: -1000, width: 1, height: 1))
            picker.isHidden = true
            picker.alpha = 0.0
            window.addSubview(picker)
            hiddenPicker = picker
        }

        for subview in picker.subviews {
            if let button = subview as? UIButton {
                button.sendActions(for: .touchUpInside)
                return true
            }
        }
        return false
    }

    private static func activeKeyWindow() -> UIWindow? {
        if #available(iOS 13.0, *) {
            for scene in UIApplication.shared.connectedScenes {
                guard let windowScene = scene as? UIWindowScene,
                      windowScene.activationState == .foregroundActive
                else { continue }
                if let key = windowScene.windows.first(where: { $0.isKeyWindow }) {
                    return key
                }
                if let first = windowScene.windows.first {
                    return first
                }
            }
        }
        return UIApplication.shared.windows.first { $0.isKeyWindow }
            ?? UIApplication.shared.windows.first
    }
}
