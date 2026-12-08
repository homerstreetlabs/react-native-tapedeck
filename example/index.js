// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import { AppRegistry } from 'react-native';
import TrackPlayer from 'react-native-tapedeck';

import App from './src/App';
import { withScenarioProbe } from './src/scenarios/runner';
import { PlaybackService } from './src/services';
import { name as appName } from './app.json';

const Root = withScenarioProbe(App);

AppRegistry.registerComponent(appName, () => Root);
TrackPlayer.registerPlaybackService(() => PlaybackService);
