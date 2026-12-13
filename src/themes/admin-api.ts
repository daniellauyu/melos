import type { ThemeConfig } from '../services/theme-view';
export { default as AdminIcon } from '../components/AdminIcon.astro';
export { default as DisplayModePicker } from '../components/DisplayModePicker.astro';
export { default as ThemePreviewButton } from '../components/ThemePreviewButton.astro';
export { SITE_STATS_OPTIONS } from '../services/site-stats';
export { SOCIAL_URL_CHANNELS } from '../schema';

export interface SettingsProps {
  site: ThemeConfig;
  activeTab: string;
  csrf: string;
  categorySuggestions: string[];
  submitted?: FormData;
}

export { adminHref } from '../utils/admin-path';
