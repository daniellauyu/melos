import type { SiteConfig } from '../schema';
import Article from './views/Article.astro';
import Discovery from './views/Discovery.astro';
import Home from './views/Home.astro';
import Moment from './views/Moment.astro';
import Moments from './views/Moments.astro';
import NotFound from './views/NotFound.astro';
import Page from './views/Page.astro';
import Posts from './views/Posts.astro';

const shared = { Home, Posts, Article, Moments, Moment, Page, Discovery, NotFound };
type MelosThemeRenderers = typeof shared & { isAria: boolean };

export const themeRenderers = {
  aria: { ...shared, isAria: true },
  ink: { ...shared, isAria: false },
  minimal: { ...shared, isAria: false },
} satisfies Record<SiteConfig['theme'], MelosThemeRenderers>;
