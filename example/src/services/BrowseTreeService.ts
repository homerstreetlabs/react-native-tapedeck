import { Platform } from 'react-native';
import TrackPlayer, { type BrowseNode } from 'react-native-audio-player';

/**
 * Demo browse tree for D1a (Android Auto foundation) + D2a (CarPlay
 * foundation).
 *
 * Tree shape:
 *   root
 *     ├── cat-news      (browsable)
 *     │     ├── ep-1    (playable)
 *     │     └── ep-2    (playable)
 *     └── cat-music     (browsable)
 *           └── trk-1   (playable)
 *
 * The same resolver feeds Android Auto's `MediaBrowserService` and
 * CarPlay's `CPListTemplate`/`CPTabBarTemplate`. On iOS we additionally
 * surface the two top-level categories as CarPlay tabs via
 * `setCarPlayTabs(...)`.
 *
 * To exercise this with the Android Auto Desktop Head Unit (DHU), follow
 * the steps in `docs/integration/android-auto.md`. To exercise CarPlay
 * locally, see `docs/integration/carplay.md` (Xcode → Simulator → I/O →
 * External Displays → CarPlay). The example app does not require either
 * head unit to run normally — `setBrowseTree` and `setCarPlayTabs` only
 * surface UI when an in-car dashboard actually connects.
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

  // CarPlay-only: surface the two top-level categories as tabs in the
  // CarPlay tab bar template. The same resolver above feeds the items
  // for each tab. On Android the JS wrapper short-circuits this call;
  // on web it's a no-op.
  if (Platform.OS === 'ios') {
    try {
      await TrackPlayer.setCarPlayTabs([
        { id: 'cat-news', title: 'News' },
        { id: 'cat-music', title: 'Music' },
      ]);
    } catch {
      // Non-fatal — falls back to single-list root template.
    }
  }
};
