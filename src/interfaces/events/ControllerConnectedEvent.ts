// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
export interface AndroidControllerConnectedEvent extends AndroidControllerDisconnectedEvent {
  isMediaNotificationController: boolean;
  isAutomotiveController: boolean;
  isAutoCompanionController: boolean;
}

export interface AndroidControllerDisconnectedEvent {
  package: string;
}
