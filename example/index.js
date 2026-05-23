import { AppRegistry } from 'react-native';
import TrackPlayer from '@anojht/react-native-audio-player';

import App from './src/App';
import { PlaybackService } from './src/services';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
TrackPlayer.registerPlaybackService(() => PlaybackService);
