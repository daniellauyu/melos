import type { ThemeConfig, ThemeSite } from '../services/theme-view';
import type { sections } from '../services/discovery';
import { themeDirectory } from './registry';

// Rendering choices are computed per request and never persisted in site.yml.
export interface ViewOptions {
  titles?: Partial<Record<keyof typeof sections | 'guestbook' | 'moments', string>>;
  archivePeriod?: 'year' | 'month';
  photosGap?: number;
  timeline?: Pick<ThemeConfig['moments'], 'effect' | 'maxHeight' | 'emptyText'>;
  cards?: boolean;
  postsAdvertisement?: NonNullable<ThemeConfig['aside']['ads']>['posts'];
  sectionBars?: boolean;
  pageBanners?: ThemeConfig['aria']['sectionBanners'];
  search?: ThemeConfig['aria']['search'];
  feed?: { thumbnails: boolean; grid: boolean };
  article?: { pin: boolean; footer: boolean; pager: boolean; relatedCovers: boolean };
  home?: {
    carousel?: { source: 'manual' | 'recent'; count: number; items: { title: string; href: string; image: string }[] };
    popularPostsCount?: number;
    hideHeatmap?: boolean;
    hideMoments?: boolean;
    momentTags?: boolean;
    friendsInFooter?: boolean;
    scrollFriends?: boolean;
    legacyCategories?: string[];
  };
}

export type PageKind = 'home' | 'posts' | 'article' | 'moments' | 'moment' | 'page' | 'search'
  | 'guestbook' | 'notFound' | keyof typeof sections | 'other';

export interface ThemePresentation {
  initScript: string;
  views?: (config: ThemeConfig) => ViewOptions;
  sidebar: (site: ThemeSite, pathname: string, page: PageKind) => boolean;
  sidebarOverride?: (site: ThemeSite, page: PageKind) => boolean | undefined;
  sidebarData?: (site: ThemeSite, page: PageKind) => {
    recentComments?: boolean;
    popularPosts?: number;
    activity?: boolean;
    traffic?: boolean;
    siteStats?: boolean;
  } | undefined;
  styles: (site: ThemeSite, showAside: boolean, page?: PageKind) => { bodyClasses: string; css: string };
}

const presentations = import.meta.glob<ThemePresentation>('./*/presentation.ts', {
  eager: true, import: 'presentation',
});

export function presentationFor(id: ThemeConfig['theme']) {
  return presentations[`${themeDirectory(id)}/presentation.ts`];
}
