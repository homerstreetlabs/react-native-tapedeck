// Modified 2026-05-07 for pod-track-player: re-export AirPlayRoutePicker component for B2.
import * as TrackPlayer from './trackPlayer';

export * from './constants';
export * from './hooks';
export * from './interfaces';
export {
  AirPlayRoutePicker,
  type AirPlayRoutePickerProps,
} from './components/AirPlayRoutePicker';

export default TrackPlayer;
