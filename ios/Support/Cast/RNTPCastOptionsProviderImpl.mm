// RNTPCastOptionsProviderImpl.mm
//
// Default `GCKCastOptions` factory. Mirror of `CastOptionsProviderImpl.kt`.
//
// Apps that want a custom receiver application id, guest-mode controls,
// or custom session providers should ship their own class and call
// `[GCKCastContext setSharedInstanceWithOptions:]` themselves at app
// startup. This default uses the Default Media Receiver
// (`kGCKDefaultMediaReceiverApplicationID`, value `CC1AD845`) and
// disables guest mode so apps can ship without
// `NSBluetoothAlwaysUsageDescription` / `NSBluetoothPeripheralUsageDescription`
// in their Info.plist.

#if RNAP_CAST_ENABLED

#import <Foundation/Foundation.h>
#import <GoogleCast/GoogleCast.h>

@interface RNTPCastOptionsProviderImpl : NSObject

/**
 * Returns a default `GCKCastOptions` configured with the system Default
 * Media Receiver and guest mode disabled. Called reflectively by
 * `RNTPCastBridge` on first use; also available for host apps that want
 * to use the default options without writing their own provider.
 */
- (GCKCastOptions *)castOptions;

@end

@implementation RNTPCastOptionsProviderImpl

- (GCKCastOptions *)castOptions {
  // `kGCKDefaultMediaReceiverApplicationID` resolves to `CC1AD845`. Apps
  // that want a styled receiver must register their own at
  // https://cast.google.com/publish and pass the resulting app id here.
  GCKDiscoveryCriteria *criteria =
      [[GCKDiscoveryCriteria alloc] initWithApplicationID:kGCKDefaultMediaReceiverApplicationID];
  GCKCastOptions *options = [[GCKCastOptions alloc] initWithDiscoveryCriteria:criteria];

  // Guest mode requires Bluetooth permission strings in Info.plist
  // (`NSBluetoothAlwaysUsageDescription`,
  // `NSBluetoothPeripheralUsageDescription`). We default to OFF so apps
  // that don't enable guest mode aren't forced to ship those strings.
  options.physicalVolumeButtonsWillControlDeviceVolume = YES;
  options.disableDiscoveryAutostart = NO;
  options.suspendSessionsWhenBackgrounded = YES;
  // GCKCastOptions exposes `disableAnalyticsLogging` on newer SDK lines;
  // we leave it default (analytics enabled) to match Google's intent.
  return options;
}

@end

#endif // RNAP_CAST_ENABLED
