// Public exports available to trusted, build-time theme sources.
export type { ShellProps } from './shell-props';
export { SOCIAL_URL_CHANNELS } from '../schema';
export { buildSiteStatsRows } from '../services/site-stats';
export { commentsEnabled } from '../modules/registry';
export { contentPath, postListPath, sectionPath, taxonomyPath } from '../services/permalinks';
export { createSiteRuntimeClock } from '../utils/site-runtime';
export { default as ActivityHeatmap } from '../components/ActivityHeatmap.astro';
export { default as FriendCorner } from '../components/FriendCorner.astro';
export { default as CommentBadges } from '../components/CommentBadges.astro';
export { default as CoverImage } from '../components/CoverImage.astro';
export { default as DisplayModeIcon } from '../components/DisplayModeIcon.astro';
export { default as ModuleSlot } from '../components/ModuleSlot.astro';
export { default as SiteLogo } from '../components/SiteLogo.astro';
export { default as SiteMenu } from '../components/SiteMenu.astro';
export { default as SiteStatsCard } from '../components/SiteStatsCard.astro';
export { excerpt } from '../utils/markdown';
export { formatDate } from '../services/view';
export { normalizeHost } from '../services/comment-badges';
export { orderedCategoryTerms } from '../services/categories';
export { renderFooterLinks, renderNoticeHtml } from '../utils/notice';
export type { HomeProps } from './home-props';
export { default as HomeSections } from './views/HomeSections.astro';
export type { ThemePresentation, ViewOptions, PageKind } from './presentation';
export type { ThemeSite, ThemeConfig } from '../services/theme-view';

export { default as AwesomeIcon } from '../components/AwesomeIcon.astro';
export { default as AdPlacement } from '../components/AdPlacement.astro';
