import { AppRegistry } from 'react-native';
import TrackPlayer from '@anojht/react-native-audio-player';

import App from './src/App';
import { withScenarioProbe } from './src/scenarios/runner';
import { PlaybackService } from './src/services';
import { name as appName } from './app.json';

const Root = withScenarioProbe(App);

AppRegistry.registerComponent(appName, () => Root);
TrackPlayer.registerPlaybackService(() => PlaybackService);
