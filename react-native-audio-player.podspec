# Modified 2026-05-08 for react-native-audio-player: add opt-in `Cast` subspec for feature C3 (Chromecast iOS),
# and weak-link CarPlay.framework for D2a so the scene delegate compiles cleanly while the runtime entitlement
# guard ensures non-entitled host apps never instantiate it.
require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))
folly_compiler_flags = '-DFOLLY_NO_CONFIG -DFOLLY_MOBILE=1 -DFOLLY_USE_LIBCPP=1 -Wno-comma -Wno-shorten-64-to-32'

Pod::Spec.new do |s|
  s.name         = "react-native-audio-player"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"]
  s.license      = package["license"]
  s.authors      = "David Chavez"

  s.platforms    = { :ios => min_ios_version_supported }
  s.source       = { :git => "#{package['homepage']}.git", :tag => "v#{s.version}" }

  # Default subspec deliberately excludes the Cast SDK so apps that don't opt
  # in pay no IPA-size or compile-time cost. The Cast-specific Swift/ObjC
  # files live under ios/Components/CastButton and ios/Support/Cast and are
  # compiled only when the consumer app references the `Cast` subspec.
  # SwiftAudioEx is vendored under ios/Vendor/SwiftAudioEx (MIT, see the
  # LICENSE alongside it and the NOTICE at the repo root) rather than
  # pulled in as a pod dependency. Upstream is unmaintained at 1.1.0,
  # which carries an iOS 26 live-stream freeze we have to patch — and a
  # podspec's `s.dependency` can only pin a version, never a git source,
  # so a patched fork could not be expressed here. Vendoring also matches
  # how the Android side already carries KotlinAudio as in-tree source.
  # The `ios/**` glob below picks the vendored files up automatically.
  s.source_files = "ios/**/*.{h,m,mm,swift}"
  s.exclude_files = "ios/Components/CastButton/**/*", "ios/Support/Cast/**/*"
  s.private_header_files = "ios/**/*.h"
  # 5.0 to match the vendored SwiftAudioEx sources, which upstream
  # declared as Swift 5. (Was 4.2, a version modern Xcode no longer
  # accepts anyway.)
  s.swift_version = "5.0"

  # CarPlay (D2a). The scene delegate at ios/Components/CarPlay imports
  # CarPlay.framework. Listing it as a weak framework keeps the link
  # contract explicit (so dyld doesn't fail-fast on hosts with older
  # SDKs in unusual configurations) and makes it clear that nothing in
  # this library hard-requires the framework — the scene delegate is
  # only instantiated when CarPlay actually connects, which only ever
  # happens on builds with the `com.apple.developer.carplay-audio`
  # entitlement.
  s.weak_frameworks = "CarPlay"

  # Use install_modules_dependencies helper to install the dependencies if React Native version >=0.71.0.
  # See https://github.com/facebook/react-native/blob/febf6b7f33fdb4904669f99d795eba4c0f95d7bf/scripts/cocoapods/new_architecture.rb#L79.
  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"

    # Don't install the dependencies when we run `pod install` in the old architecture.
    if ENV['RCT_NEW_ARCH_ENABLED'] == '1' then
      s.compiler_flags = folly_compiler_flags + " -DRCT_NEW_ARCH_ENABLED=1"
      s.pod_target_xcconfig    = {
          "HEADER_SEARCH_PATHS" => "\"$(PODS_ROOT)/boost\"",
          "OTHER_CPLUSPLUSFLAGS" => "-DFOLLY_NO_CONFIG -DFOLLY_MOBILE=1 -DFOLLY_USE_LIBCPP=1",
          "CLANG_CXX_LANGUAGE_STANDARD" => "c++17"
      }
      s.dependency "React-Codegen"
      s.dependency "RCT-Folly"
      s.dependency "RCTRequired"
      s.dependency "RCTTypeSafety"
      s.dependency "ReactCommon/turbomodule/core"
    end
  end

  # ---------------------------------------------------------------------------
  # `Cast` subspec — opt-in Chromecast (Google Cast SDK) integration.
  #
  # Consumer apps that want Chromecast support add this line to their Podfile:
  #
  #     pod 'react-native-audio-player', :path => '../node_modules/react-native-audio-player'
  #     pod 'react-native-audio-player/Cast', :path => '../node_modules/react-native-audio-player'
  #
  # When the subspec is included, `google-cast-sdk` is pulled in and the
  # Cast-specific sources are compiled with `RNAP_CAST_ENABLED=1`. Without
  # the subspec, the always-compiled bridge in `TrackPlayer.mm` falls back
  # to reporting `no-devices` and rejecting `castConnect`/`castDisconnect`.
  #
  # The Google Cast SDK is governed by the Google Cast SDK Terms of Service
  # (not Apache-2.0). Apps opting in must accept those terms.
  # ---------------------------------------------------------------------------
  s.subspec 'Cast' do |cast|
    cast.dependency 'google-cast-sdk', '~> 4.8'
    cast.source_files = 'ios/Components/CastButton/**/*.{h,m,mm,swift}', 'ios/Support/Cast/**/*.{h,m,mm,swift}'
    cast.preserve_paths = 'ios/Components/CastButton/**/*', 'ios/Support/Cast/**/*'
    cast.pod_target_xcconfig = {
      'GCC_PREPROCESSOR_DEFINITIONS' => 'RNAP_CAST_ENABLED=1',
      'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => 'RNAP_CAST_ENABLED'
    }
  end
end
