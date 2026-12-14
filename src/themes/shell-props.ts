import type { ThemeSite } from '../services/theme-view';
import type { menuFor } from '../services/view';
import type { StoredItem } from '../store/repo';
import type { TocItem } from '../utils/markdown';
import type { ActivityHeatmapData } from '../services/heatmap';
import type { RecentComment } from '../services/recent-comments';
import type { FriendLink } from '../schema/friend-links';

export interface ShellProps {
  site: ThemeSite;
  page: import('./presentation').PageKind;
  showAdminShortcut: boolean;
  adminEntry?: string;
  showRandomPost: boolean;
  isHome: boolean;
  isArticle: boolean;
  publishedPosts: StoredItem[];
  popularPosts?: import('./home-props').HomeProps['popularPosts'];
  publishedMoments: StoredItem[];
  publishedPages: StoredItem[];
  recentComments: RecentComment[];
  nav: ReturnType<typeof menuFor>;
  toc: TocItem[];
  showAside: boolean;
  asideHeatmap?: ActivityHeatmapData;
  footerStats?: { online: number; total: number; today: number; page: number };
  footerLinks: ThemeSite['footer']['directory']['links'];
  footerFriends: FriendLink[];
  themeAssetUrl?: (assetPath: string) => string;
}
