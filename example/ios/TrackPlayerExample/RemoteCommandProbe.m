// Test hook for the device scenarios: registers an app-owned target on
// MPRemoteCommandCenter's play command, the way an app's own native code
// or another library would, and sends remote commands through the system
// so the player's targets and this one both run. Debug builds only.

#import <React/RCTBridgeModule.h>

#if DEBUG
#import <MediaPlayer/MediaPlayer.h>
#import <dlfcn.h>

static NSInteger playTargetCalls = 0;
static id playTarget = nil;

@interface RemoteCommandProbe : NSObject <RCTBridgeModule>
@end

@implementation RemoteCommandProbe

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

RCT_EXPORT_METHOD(addPlayTarget : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    if (playTarget == nil) {
      playTarget = [MPRemoteCommandCenter.sharedCommandCenter.playCommand
          addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *event) {
            playTargetCalls += 1;
            return MPRemoteCommandHandlerStatusSuccess;
          }];
    }
    resolve(nil);
  });
}

RCT_EXPORT_METHOD(playTargetCalls : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  dispatch_async(dispatch_get_main_queue(), ^{
    resolve(@(playTargetCalls));
  });
}

// 0 play, 1 pause, 4 next track, 5 previous track.
RCT_EXPORT_METHOD(sendCommand : (double)command resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  void *handle = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_LAZY);
  Boolean (*send)(uint32_t, CFDictionaryRef) = handle ? dlsym(handle, "MRMediaRemoteSendCommand") : NULL;
  if (send == NULL) {
    reject(@"unavailable", @"MRMediaRemoteSendCommand is not available", nil);
    return;
  }
  resolve(@(send((uint32_t)command, NULL)));
}

@end
#endif
