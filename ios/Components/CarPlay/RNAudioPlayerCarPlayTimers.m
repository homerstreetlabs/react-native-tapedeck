// RNAudioPlayerCarPlayTimers.m
//
// See the header for why this exists.

#import "RNAudioPlayerCarPlayTimers.h"

#import <UIKit/UIKit.h>
#import <objc/runtime.h>

@implementation RNAudioPlayerCarPlayTimers

static BOOL sStarted = NO;
/// Main thread only. YES while the timer modules run in background mode
/// because of this class and not because UIKit said so.
static BOOL sHeldInBackground = NO;
static NSHashTable *sTimingModules;
static void (*sOriginalSetup)(id, SEL);

/// Runs in place of `-[RCTTiming setup]`, which both of its initializers
/// call: remembers the instance, since React Native keeps it out of reach.
static void RNAPTimingSetup(id timing, SEL _cmd) {
  sOriginalSetup(timing, _cmd);
  @synchronized (sTimingModules) {
    [sTimingModules addObject:timing];
  }
  // A runtime that starts while CarPlay is the only thing on screen. The
  // module's own first check runs on the main queue before this block.
  dispatch_async(dispatch_get_main_queue(), ^{
    if (sHeldInBackground) [RNAudioPlayerCarPlayTimers apply];
  });
}

+ (void)load {
  Class timing = NSClassFromString(@"RCTTiming");
  SEL setup = NSSelectorFromString(@"setup");
  Method method = timing != Nil ? class_getInstanceMethod(timing, setup) : NULL;
  if (method == NULL ||
      ![timing instancesRespondToSelector:NSSelectorFromString(@"appDidMoveToBackground")] ||
      ![timing instancesRespondToSelector:NSSelectorFromString(@"appDidMoveToForeground")]) {
    return;
  }
  sTimingModules = [NSHashTable weakObjectsHashTable];
  sOriginalSetup = (void (*)(id, SEL))method_setImplementation(method, (IMP)RNAPTimingSetup);
}

+ (void)start {
  if (!sStarted) {
    sStarted = YES;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    for (NSNotificationName name in @[
           UISceneWillEnterForegroundNotification,
           UISceneDidActivateNotification,
           UISceneDidEnterBackgroundNotification,
           UISceneDidDisconnectNotification,
           // The timer module returns to its display link on these two,
           // whether or not a phone window is there to tick it.
           UIApplicationWillEnterForegroundNotification,
           UIApplicationDidBecomeActiveNotification,
         ]) {
      [center addObserver:self selector:@selector(stateChanged) name:name object:nil];
    }
  }
  [self apply];
}

// Deferred one turn: UIKit posts these while the activation states are
// still changing, and the timer module handles the application-level ones
// itself, which has to happen first.
+ (void)stateChanged {
  dispatch_async(dispatch_get_main_queue(), ^{
    [self apply];
  });
}

+ (BOOL)hasForegroundWindowScene {
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:UIWindowScene.class]) continue;
    if (scene.activationState == UISceneActivationStateForegroundActive ||
        scene.activationState == UISceneActivationStateForegroundInactive) {
      return YES;
    }
  }
  return NO;
}

+ (void)apply {
  if (UIApplication.sharedApplication.applicationState == UIApplicationStateBackground) {
    // UIKit told the timer module itself, and will tell it again on the
    // way back.
    sHeldInBackground = NO;
    return;
  }
  if ([self hasForegroundWindowScene]) {
    if (sHeldInBackground) {
      sHeldInBackground = NO;
      [self tellTimingModules:NSSelectorFromString(@"appDidMoveToForeground")];
    }
    return;
  }
  // Every time, not only on a change: a real "did become active" with no
  // phone window puts the module back on the display link. The handler
  // does nothing new when the module is already in background mode.
  sHeldInBackground = YES;
  [self tellTimingModules:NSSelectorFromString(@"appDidMoveToBackground")];
}

+ (void)tellTimingModules:(SEL)handler {
  NSArray *modules;
  @synchronized (sTimingModules) {
    modules = sTimingModules.allObjects;
  }
  for (id timing in modules) {
    ((void (*)(id, SEL))[timing methodForSelector:handler])(timing, handler);
  }
}

@end
