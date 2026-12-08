import type { ThemeSite } from '../services/theme-view';
import type { menuFor } from '../services/view';
import type { StoredItem } from '../store/repo';
import type { TocItem } from '../utils/markdown';

export interface ShellProps {
  site: ThemeSite;
  publishedPosts: StoredItem[];
  publishedMoments: StoredItem[];
  publishedPages: StoredItem[];
  nav: ReturnType<typeof menuFor>;
  toc: TocItem[];
  showAside: boolean;
  runtimeDays: number | null;
}
