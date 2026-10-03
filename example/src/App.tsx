// Modified 2026-05-08 for react-native-audio-player: render AirPlayDemo and sleep timer demo bottom sheets in example app.
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Linking,
  StatusBar,
  StyleSheet,
  View,
  Platform,
  Dimensions,
} from 'react-native';
import TrackPlayer, { useActiveTrack } from '@anojht/react-native-audio-player';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaView, SafeAreaProvider } from 'react-native-safe-area-context';
import BottomSheet from '@gorhom/bottom-sheet';

import {
  AirPlayDemo,
  BrowseDemo,
  Button,
  CastPanel,
  OptionSheet,
  ActionSheet,
  CacheSheet,
  PlayerControls,
  PreloadDemo,
  Progress,
  SleepTimerDemo,
  TrackChangeReason,
  Spacer,
  TrackInfo,
} from './components';
import {
  QueueInitialTracksService,
  RegisterBrowseTreeDemo,
  SetupService,
} from './services';
import { SponsorCard } from './components/SponsorCard';

export default function App() {
  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={styles.gestureContainer}>
        <Inner />
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

const Inner: React.FC = () => {
  const track = useActiveTrack();
  const isPlayerReady = useSetupPlayer();

  // options bottom sheet
  const optionsSheetRef = useRef<BottomSheet>(null);
  const optionsSheetSnapPoints = useMemo(() => ['40%'], []);
  const handleOptionsPress = useCallback(() => {
    optionsSheetRef.current?.snapToIndex(0);
  }, [optionsSheetRef]);

  // actions bottom sheet
  const actionsSheetRef = useRef<BottomSheet>(null);
  const actionsSheetSnapPoints = useMemo(() => ['40%'], []);
  const handleActionsPress = useCallback(() => {
    actionsSheetRef.current?.snapToIndex(0);
  }, [actionsSheetRef]);

  // cache bottom sheet
  const cacheSheetRef = useRef<BottomSheet>(null);
  const cacheSheetSnapPoints = useMemo(() => ['55%'], []);
  const handleCachePress = useCallback(() => {
    cacheSheetRef.current?.snapToIndex(0);
  }, [cacheSheetRef]);

  // sleep timer bottom sheet
  const sleepSheetRef = useRef<BottomSheet>(null);
  const sleepSheetSnapPoints = useMemo(() => ['65%'], []);
  const handleSleepPress = useCallback(() => {
    sleepSheetRef.current?.snapToIndex(0);
  }, [sleepSheetRef]);

  const carSheetRef = useRef<BottomSheet>(null);
  const carSheetSnapPoints = useMemo(() => ['65%'], []);
  const handleCarPress = useCallback(() => {
    carSheetRef.current?.snapToIndex(0);
  }, [carSheetRef]);

  useEffect(() => {
    function deepLinkHandler(data: { url: string }) {
      console.log('deepLinkHandler', data.url);
    }

    // This event will be fired when the app is already open and the notification is clicked
    const subscription = Linking.addEventListener('url', deepLinkHandler);

    // When you launch the closed app from the notification or any other link
    Linking.getInitialURL().then((url) => console.log('getInitialURL', url));

    return () => {
      subscription.remove();
    };
  }, []);

  if (!isPlayerReady) {
    return (
      <SafeAreaView style={styles.screenContainer}>
        <ActivityIndicator />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screenContainer}>
      <StatusBar barStyle={'light-content'} />
      <View style={styles.contentContainer}>
        <View style={styles.topBarContainer}>
          <Button title="Options" onPress={handleOptionsPress} type="primary" />
          <Button title="Actions" onPress={handleActionsPress} type="primary" />
          <Button title="Cache" onPress={handleCachePress} type="primary" />
          <Button title="Sleep" onPress={handleSleepPress} type="primary" />
          <Button title="Car" onPress={handleCarPress} type="primary" />
        </View>
        <TrackInfo track={track} />
        <TrackChangeReason />
        <Progress live={track?.isLiveStream} />
        <Spacer />
        <PlayerControls />
        <Spacer />
        <PreloadDemo />
        <AirPlayDemo />
        <CastPanel />
        <Spacer mode={'expand'} />
        <SponsorCard />
      </View>
      <BottomSheet
        index={-1}
        ref={optionsSheetRef}
        enablePanDownToClose={true}
        snapPoints={optionsSheetSnapPoints}
        handleIndicatorStyle={styles.sheetHandle}
        backgroundStyle={styles.sheetBackgroundContainer}
      >
        <OptionSheet />
      </BottomSheet>
      <BottomSheet
        index={-1}
        ref={actionsSheetRef}
        enablePanDownToClose={true}
        snapPoints={actionsSheetSnapPoints}
        handleIndicatorStyle={styles.sheetHandle}
        backgroundStyle={styles.sheetBackgroundContainer}
      >
        <ActionSheet />
      </BottomSheet>
      <BottomSheet
        index={-1}
        ref={cacheSheetRef}
        enablePanDownToClose={true}
        snapPoints={cacheSheetSnapPoints}
        handleIndicatorStyle={styles.sheetHandle}
        backgroundStyle={styles.sheetBackgroundContainer}
      >
        <CacheSheet />
      </BottomSheet>
      <BottomSheet
        index={-1}
        ref={sleepSheetRef}
        enablePanDownToClose={true}
        snapPoints={sleepSheetSnapPoints}
        handleIndicatorStyle={styles.sheetHandle}
        backgroundStyle={styles.sheetBackgroundContainer}
      >
        <SleepTimerDemo />
      </BottomSheet>
      <BottomSheet
        index={-1}
        ref={carSheetRef}
        enablePanDownToClose={true}
        snapPoints={carSheetSnapPoints}
        handleIndicatorStyle={styles.sheetHandle}
        backgroundStyle={styles.sheetBackgroundContainer}
      >
        <BrowseDemo />
      </BottomSheet>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  gestureContainer: { flex: 1 },
  screenContainer: {
    flex: 1,
    backgroundColor: '#212121',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: Platform.OS === 'web' ? Dimensions.get('window').height : '100%',
  },
  contentContainer: {
    flex: 1,
    alignItems: 'center',
  },
  topBarContainer: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  sheetBackgroundContainer: {
    backgroundColor: '#181818',
  },
  sheetHandle: {
    backgroundColor: 'white',
  },
});

function useSetupPlayer() {
  const [playerReady, setPlayerReady] = useState<boolean>(false);

  useEffect(() => {
    let unmounted = false;
    (async () => {
      await SetupService();
      if (unmounted) return;
      setPlayerReady(true);
      const queue = TrackPlayer.getQueue();
      if (queue.length <= 0) {
        await QueueInitialTracksService();
      }
      // Register a browse tree so Android Auto and CarPlay can list the
      // example categories. The Car sheet republishes it on request.
      try {
        await RegisterBrowseTreeDemo();
      } catch {
        // Don't break the example if the browse-tree demo fails to wire.
      }
    })();
    return () => {
      unmounted = true;
    };
  }, []);
  return playerReady;
}
