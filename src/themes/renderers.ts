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
type MelosThemeRenderers = typeof shared & { isJoe: boolean };

export const themeRenderers = {
  ink: { ...shared, isJoe: false },
  minimal: { ...shared, isJoe: false },
  joe: { ...shared, isJoe: true },
} satisfies Record<SiteConfig['theme'], MelosThemeRenderers>;
