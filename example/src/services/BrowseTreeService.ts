// Modified 2026-05-11 for react-native-audio-player: D1b — handle
// `"search:"`-prefixed parentIds and return matching demo nodes so Android
// Auto's voice-search UI renders results in the dashboard.
import { Platform } from 'react-native';
import TrackPlayer, {
  BROWSE_SEARCH_PARENT_ID_PREFIX,
  type BrowseNode,
} from '@anojht/react-native-audio-player';

/**
 * Demo browse tree for D1a (Android Auto foundation) + D2a (CarPlay
 * foundation) + D1b (Android Auto voice-search results).
 *
 * Tree shape:
 *   root
 *     ├── cat-news      (browsable)
 *     │     ├── ep-1    (playable)
 *     │     └── ep-2    (playable)
 *     └── cat-music     (browsable)
 *           └── trk-1   (playable)
 *
 * `revision` changes the tree for republish tests: from revision 1, News
 * gains an "Update <n>" episode, and News holds a browsable Archive folder
 * in even revisions only.
 *
 * Search:
 *   parentId = "search:<query>" → case-insensitive substring match
 *   against the demo `title` + `subtitle` fields. Returns up to 25 hits.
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
export const RegisterBrowseTreeDemo = async (revision = 0): Promise<void> => {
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
  if (revision > 0) {
    news.push({
      id: `ep-update-${revision}`,
      title: `Update ${revision}`,
      subtitle: 'Republished',
      playable: true,
      browsable: false,
    });
  }
  if (revision % 2 === 0) {
    news.push({
      id: 'cat-archive',
      title: 'Archive',
      playable: false,
      browsable: true,
    });
  }
  const archive: BrowseNode[] = [
    {
      id: 'ep-old',
      title: 'Last Year',
      subtitle: 'Archive',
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

  // Pool of every playable demo node, used to power voice-search.
  const allPlayables: BrowseNode[] = [...news, ...music];

  await TrackPlayer.setBrowseTree('root', async (parentId, query) => {
    if (parentId.startsWith(BROWSE_SEARCH_PARENT_ID_PREFIX)) {
      // Prefer the explicit `query` arg (D1b); fall back to slicing the
      // prefix for forward-compat with older builds.
      const raw =
        query ?? parentId.slice(BROWSE_SEARCH_PARENT_ID_PREFIX.length);
      const needle = raw.trim().toLowerCase();
      if (needle.length === 0) return [];
      const hits = allPlayables.filter((node) => {
        const hay = `${node.title} ${node.subtitle ?? ''}`.toLowerCase();
        return hay.includes(needle);
      });
      return hits.slice(0, 25);
    }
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
      case 'cat-archive':
        return revision % 2 === 0 ? archive : [];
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
