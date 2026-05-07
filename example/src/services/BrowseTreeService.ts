import TrackPlayer, { type BrowseNode } from 'react-native-track-player';

/**
 * Demo browse tree for D1a (Android Auto foundation).
 *
 * Tree shape:
 *   root
 *     ├── cat-news      (browsable)
 *     │     ├── ep-1    (playable)
 *     │     └── ep-2    (playable)
 *     └── cat-music     (browsable)
 *           └── trk-1   (playable)
 *
 * To exercise this with the Android Auto Desktop Head Unit (DHU), follow
 * the steps in `docs/integration/android-auto.md`. The example app does
 * not require DHU to run normally — `setBrowseTree` is a no-op on
 * iOS/web in D1a, and on Android the service is dormant until a
 * MediaBrowser client (Auto, Companion app, etc.) connects.
 */
export const RegisterBrowseTreeDemo = async (): Promise<void> => {
  const news: BrowseNode[] = [
    {
      id: 'ep-1',
      title: 'Daily Briefing',
      subtitle: 'Today',
      playable: true,
      browsable: false,
    },
    {
      id: 'ep-2',
      title: 'Tech Roundup',
      subtitle: 'Yesterday',
      playable: true,
      browsable: false,
    },
  ];
  const music: BrowseNode[] = [
    {
      id: 'trk-1',
      title: 'Pure (Demo)',
      subtitle: 'David Chavez',
      playable: true,
      browsable: false,
    },
  ];

  await TrackPlayer.setBrowseTree('root', async (parentId) => {
    switch (parentId) {
      case 'root':
        return [
          {
            id: 'cat-news',
            title: 'News',
            playable: false,
            browsable: true,
          },
          {
            id: 'cat-music',
            title: 'Music',
            playable: false,
            browsable: true,
          },
        ];
      case 'cat-news':
        return news;
      case 'cat-music':
        return music;
      default:
        return [];
    }
  });
};
