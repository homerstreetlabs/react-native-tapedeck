// RNAudioPlayerCarPlayTimers.h
//
// Keeps JavaScript timers running while the app is on the CarPlay screen
// and has no window on the phone.
//
// React Native's timer module (`RCTTiming`) drives `setTimeout` and
// `setInterval` from a display link while UIKit reports the application
// as active, and from a run loop timer once it hears that the application
// entered the background. A CarPlay scene in the foreground keeps the
// application active, but a display link only ticks for a window that is
// on screen. With CarPlay showing and no phone window in the foreground,
// timers are created and never fire: no retry backoff, no request
// timeout, no interval.
//
// This class makes the timer module follow the phone window instead of
// the application. It calls the module's own background and foreground
// handlers, the ones its notification observers call, when the last phone
// window leaves the foreground while the application stays active and
// when a phone window comes back.
//
// It calls the handlers directly and posts nothing. The application
// notifications that would have the same effect on `RCTTiming` also reach
// every other observer in the process, and several SDKs stop work on
// "entered background" that only "will enter foreground" restarts.
//
// `RCTTiming` and its two handlers are internal to React Native. They are
// looked up by name at run time; when either is missing this class does
// nothing and timers behave as React Native ships them.

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface RNAudioPlayerCarPlayTimers : NSObject

/// Starts following scene changes and applies the current state. Call on
/// the main thread when a CarPlay scene connects. Safe to call again.
+ (void)start;

@end

NS_ASSUME_NONNULL_END
