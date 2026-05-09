// RNTPCastBridgeProtocol.h
//
// Forward declaration of the Cast bridge dispatch surface. This header
// lives outside the `Cast` subspec so it is always compiled — even when
// the consumer app does NOT opt into the Cast subspec. It MUST NOT
// import any Google Cast SDK headers.
//
// `TrackPlayer.mm` imports this header so that the `@selector(...)`
// dispatch calls into `RNTPCastBridge` (looked up at runtime via
// `NSClassFromString`) compile without `-Wundeclared-selector`
// warnings. The concrete `RNTPCastBridge` declares conformance to
// `RNTPCastBridgeProtocol` so the selectors stay in sync.
//
// We also re-declare `RNTPCastEventEmitter` here (the inverse of the
// dispatch surface — what `RNTPCastBridge` calls back into on
// `TrackPlayer`) so both sides have a single source of truth.

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@protocol RNTPCastEventEmitter <NSObject>
- (void)sendEvent:(NSString *)name body:(nullable id)body;
@end

@protocol RNTPCastBridgeProtocol <NSObject>
- (void)setEventEmitter:(nullable id<RNTPCastEventEmitter>)emitter;
- (NSString *)getState;
- (NSArray<NSDictionary *> *)getDevices;
- (BOOL)connectToDeviceId:(NSString *)deviceId;
- (BOOL)disconnect;
@end

NS_ASSUME_NONNULL_END
