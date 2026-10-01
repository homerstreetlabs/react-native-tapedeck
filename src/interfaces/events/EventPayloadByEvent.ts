// Modified 2026-05-07 for react-native-audio-player: register Cast event payloads for feature C2
import { Event } from '../../constants';
import type {
  CastDeviceConnectedEvent,
  CastDeviceDisconnectedEvent,
  CastStateChangedEvent,
} from '../Cast';
import type { PlaybackState } from '../PlaybackState';
import type {
  AudioCommonMetadataReceivedEvent,
  AudioMetadataReceivedEvent,
} from './AudioMetadataReceivedEvent';
import type { AudioRouteChangedEvent } from './AudioRouteChangedEvent';
import type { BrowseChildrenRequestedEvent } from './BrowseChildrenRequestedEvent';
import type { BrowseRefreshRequestedEvent } from './BrowseRefreshRequestedEvent';
import type {
  AndroidControllerConnectedEvent,
  AndroidControllerDisconnectedEvent,
} from './ControllerConnectedEvent';
import type { MediaMetadataChangedEvent } from './MediaMetadataChangedEvent';
import type { PlaybackActiveTrackChangedEvent } from './PlaybackActiveTrackChangedEvent';
import type { PlaybackErrorEvent } from './PlaybackErrorEvent';
import type { PlaybackPlayWhenReadyChangedEvent } from './PlaybackPlayWhenReadyChangedEvent';
import type { PlaybackProgressUpdatedEvent } from './PlaybackProgressUpdatedEvent';
import type { PlaybackQueueEndedEvent } from './PlaybackQueueEndedEvent';
import type { PlaybackResumeEvent } from './PlaybackResumeEvent';
import type { PlayerErrorEvent } from './PlayerErrorEvent';
import type {
  PreloadCompletedEvent,
  PreloadFailedEvent,
  PreloadProgressEvent,
} from './PreloadEvent';
import type { RemoteDuckEvent } from './RemoteDuckEvent';
import type { RemoteJumpBackwardEvent } from './RemoteJumpBackwardEvent';
import type { RemoteJumpForwardEvent } from './RemoteJumpForwardEvent';
import type { RemotePlayIdEvent } from './RemotePlayIdEvent';
import type { RemotePlaySearchEvent } from './RemotePlaySearchEvent';
import type { RemoteSeekEvent } from './RemoteSeekEvent';
import type { RemoteSetRatingEvent } from './RemoteSetRatingEvent';
import type { RemoteSkipEvent } from './RemoteSkipEvent';
import type {
  SleepTimerExpiredEvent,
  SleepTimerTickEvent,
} from './SleepTimerEvent';

export type EventPayloadByEvent = {
  [Event.PlayerError]: PlayerErrorEvent;
  [Event.PlaybackState]: PlaybackState;
  [Event.PlaybackError]: PlaybackErrorEvent;
  [Event.PlaybackQueueEnded]: PlaybackQueueEndedEvent;
  [Event.PlaybackActiveTrackChanged]: PlaybackActiveTrackChangedEvent;
  [Event.PlaybackPlayWhenReadyChanged]: PlaybackPlayWhenReadyChangedEvent;
  [Event.PlaybackProgressUpdated]: PlaybackProgressUpdatedEvent;
  [Event.RemotePlay]: never;
  [Event.RemotePlayPause]: never;
  [Event.RemotePlayId]: RemotePlayIdEvent;
  [Event.RemotePlaySearch]: RemotePlaySearchEvent;
  [Event.RemotePause]: never;
  [Event.RemoteStop]: never;
  [Event.RemoteSkip]: RemoteSkipEvent;
  [Event.RemoteNext]: never;
  [Event.RemotePrevious]: never;
  [Event.RemoteJumpForward]: RemoteJumpForwardEvent;
  [Event.RemoteJumpBackward]: RemoteJumpBackwardEvent;
  [Event.RemoteSeek]: RemoteSeekEvent;
  [Event.RemoteSetRating]: RemoteSetRatingEvent;
  [Event.RemoteDuck]: RemoteDuckEvent;
  [Event.RemoteLike]: never;
  [Event.RemoteDislike]: never;
  [Event.RemoteBookmark]: never;
  [Event.PlaybackResume]: PlaybackResumeEvent;
  [Event.MetadataChapterReceived]: AudioMetadataReceivedEvent;
  [Event.MetadataTimedReceived]: AudioMetadataReceivedEvent;
  [Event.MetadataCommonReceived]: AudioCommonMetadataReceivedEvent;
  [Event.MediaMetadataChanged]: MediaMetadataChangedEvent;
  [Event.AndroidConnectorConnected]: AndroidControllerConnectedEvent;
  [Event.AndroidConnectorDisconnected]: AndroidControllerDisconnectedEvent;
  [Event.SleepTimerExpired]: SleepTimerExpiredEvent;
  [Event.SleepTimerTick]: SleepTimerTickEvent;
  [Event.PreloadProgress]: PreloadProgressEvent;
  [Event.PreloadCompleted]: PreloadCompletedEvent;
  [Event.PreloadFailed]: PreloadFailedEvent;
  [Event.CastStateChanged]: CastStateChangedEvent;
  [Event.CastDeviceConnected]: CastDeviceConnectedEvent;
  [Event.CastDeviceDisconnected]: CastDeviceDisconnectedEvent;
  [Event.BrowseChildrenRequested]: BrowseChildrenRequestedEvent;
  [Event.BrowseRefreshRequested]: BrowseRefreshRequestedEvent;
  [Event.AudioRouteChanged]: AudioRouteChangedEvent;
};

type Simplify<T> = { [KeyType in keyof T]: T[KeyType] } & {};

export type EventPayloadByEventWithType = {
  [K in keyof EventPayloadByEvent]: EventPayloadByEvent[K] extends never
    ? { type: K }
    : Simplify<EventPayloadByEvent[K] & { type: K }>;
};
