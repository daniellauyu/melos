import type { ThemeSite } from '../services/theme-view';
import type { menuFor } from '../services/view';
import type { StoredItem } from '../store/repo';
import type { TocItem } from '../utils/markdown';
import type { ActivityHeatmapData } from '../services/heatmap';

export interface ShellProps {
  site: ThemeSite;
  showAdminShortcut: boolean;
  showRandomPost: boolean;
  publishedPosts: StoredItem[];
  publishedMoments: StoredItem[];
  publishedPages: StoredItem[];
  nav: ReturnType<typeof menuFor>;
  toc: TocItem[];
  showAside: boolean;
  runtimeDays: number | null;
  asideHeatmap?: ActivityHeatmapData;
  footerStats?: { online: number; total: number; today: number; page: number };
}
