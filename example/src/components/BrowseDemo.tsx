import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  Event,
  type BrowseTreeInfo,
} from '@anojht/react-native-audio-player';
import { BottomSheetScrollView } from '@gorhom/bottom-sheet';

import { RegisterBrowseTreeDemo } from '../services';
import { Button } from './Button';
import { Spacer } from './Spacer';

/**
 * Car browsing demo. Republishes the browse tree when Android Auto or
 * CarPlay asks for fresh content, and shows what the player persisted.
 * "Republish" bumps the tree's revision: News gains an item and the
 * Archive folder comes and goes, so an open CarPlay list can be checked
 * for in-place updates.
 */
export const BrowseDemo: React.FC = () => {
  const [info, setInfo] = useState<BrowseTreeInfo | null>(null);
  const [lastRefresh, setLastRefresh] = useState('none yet');
  const [revision, setRevision] = useState(0);
  const revisionRef = useRef(0);

  const refresh = useCallback(async () => {
    setInfo(await TrackPlayer.getBrowseTreeInfo());
  }, []);

  const publish = useCallback(
    async (next: number) => {
      revisionRef.current = next;
      setRevision(next);
      await RegisterBrowseTreeDemo(next);
      await refresh();
    },
    [refresh]
  );

  useEffect(() => {
    refresh();
    const subscription = TrackPlayer.addEventListener(
      Event.BrowseRefreshRequested,
      async (event) => {
        setLastRefresh(
          `${event.platform}${event.package ? ` (${event.package})` : ''} ` +
            `at ${new Date().toLocaleTimeString()}`
        );
        await publish(revisionRef.current);
      }
    );
    return () => subscription.remove();
  }, [publish, refresh]);

  return (
    <BottomSheetScrollView>
      <Spacer />
      <View style={styles.box}>
        <Text style={styles.line}>
          Persisted tree:{' '}
          <Text style={styles.value}>
            {info === null
              ? '…'
              : info.hasPersistedTree
                ? `yes, root ${info.rootId}`
                : 'no'}
          </Text>
        </Text>
        <Text style={styles.line}>
          Last refresh request: <Text style={styles.value}>{lastRefresh}</Text>
        </Text>
        <Text style={styles.line}>
          Revision: <Text style={styles.value}>{revision}</Text>
        </Text>
      </View>
      <Button
        title={'Republish browse tree'}
        type={'primary'}
        onPress={() => publish(revision + 1)}
      />
      <Button title={'Refresh info'} type={'primary'} onPress={refresh} />
    </BottomSheetScrollView>
  );
};

const styles = StyleSheet.create({
  box: {
    padding: 16,
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#222',
    borderRadius: 8,
  },
  line: {
    color: '#bbb',
    fontSize: 14,
    marginBottom: 4,
  },
  value: {
    color: '#fff',
    fontWeight: '600',
  },
});
