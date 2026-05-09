// Modified 2026-05-08 for react-native-audio-player: export components barrel (CastButton from C2) and re-export AirPlayRoutePicker component for B2.
import * as TrackPlayer from './trackPlayer';

export * from './components';
export * from './constants';
export * from './hooks';
export * from './interfaces';
export {
  AirPlayRoutePicker,
  type AirPlayRoutePickerProps,
} from './components/AirPlayRoutePicker';

export default TrackPlayer;
