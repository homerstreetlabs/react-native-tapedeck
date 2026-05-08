// AirPlayRoutePickerView.swift
//
// Thin wrapper around `AVRoutePickerView` (iOS 11+) so it can be used as a
// React Native view. The view manager (Objective-C) constructs an instance,
// sets prop values directly, and adds it to the RN view hierarchy.

import AVKit
import Foundation
import UIKit

@objc(PodTrackPlayerAirPlayRoutePickerView)
public class AirPlayRoutePickerView: UIView {

    private let routePickerView: AVRoutePickerView

    @objc public override init(frame: CGRect) {
        if #available(iOS 11.0, *) {
            routePickerView = AVRoutePickerView(frame: frame)
        } else {
            // Pre-iOS 11 fallback: construct an empty wrapper that renders
            // nothing. The minimum deployment target on RN apps using this
            // library is well above iOS 11, so this branch is defensive.
            routePickerView = AVRoutePickerView()
        }
        super.init(frame: frame)
        addSubview(routePickerView)
        routePickerView.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            routePickerView.topAnchor.constraint(equalTo: topAnchor),
            routePickerView.bottomAnchor.constraint(equalTo: bottomAnchor),
            routePickerView.leadingAnchor.constraint(equalTo: leadingAnchor),
            routePickerView.trailingAnchor.constraint(equalTo: trailingAnchor),
        ])
    }

    public required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    // MARK: - Prop setters (called from the view manager)

    // UIView's tintColor is the right place to forward to AVRoutePickerView.
    // We override the property directly instead of declaring an @objc
    // setTintColor: method (which would conflict with UIView's existing
    // selector of the same name).
    public override var tintColor: UIColor! {
        didSet {
            routePickerView.tintColor = tintColor
        }
    }

    @objc public func setActiveTintColor(_ color: UIColor?) {
        if #available(iOS 11.0, *) {
            routePickerView.activeTintColor = color
        }
    }

    @objc public func setPrioritizesVideoDevices(_ value: Bool) {
        if #available(iOS 13.0, *) {
            routePickerView.prioritizesVideoDevices = value
        }
    }

    // MARK: - Imperative present helper

    /// Programmatically present the system AirPlay picker.
    ///
    /// AVKit doesn't expose a public API to do this. The widely-used
    /// workaround is to look up the underlying button inside
    /// `AVRoutePickerView` and synthesize a touch event on it. Apple has
    /// not formally endorsed this path; it is fragile across iOS major
    /// versions but has been stable since iOS 11 in practice.
    @discardableResult
    @objc public func presentPicker() -> Bool {
        for subview in routePickerView.subviews {
            if let button = subview as? UIButton {
                button.sendActions(for: .touchUpInside)
                return true
            }
        }
        return false
    }
}
