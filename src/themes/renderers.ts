import type { SiteConfig } from '../schema';
import { themeDirectory } from './registry';
import Article from './views/Article.astro';
import Discovery from './views/Discovery.astro';
import Home from './views/Home.astro';
import Moment from './views/Moment.astro';
import Moments from './views/Moments.astro';
import NotFound from './views/NotFound.astro';
import Page from './views/Page.astro';
import Posts from './views/Posts.astro';

import FriendLinks from './views/FriendLinks.astro';
import SearchResults from './views/SearchResults.astro';
import SearchRecommendations from './views/SearchRecommendations.astro';

const shared = { Home, Posts, Article, Moments, Moment, Page, Discovery, NotFound, FriendLinks, SearchResults, SearchRecommendations };
const overrides = import.meta.glob([
  './*/{Home,Posts,Article,Moments,Moment,Page,Discovery,NotFound,FriendLinks,SearchResults,SearchRecommendations}.astro',
  '!./views/**',
], { eager: true, import: 'default' });

const renderers = new Map<string, typeof shared>();
for (const [file, view] of Object.entries(overrides)) {
  const [, id, filename] = file.split('/');
  if (!id || !filename) throw new Error(`无效的主题视图路径 ${file}`);
  const key = filename.slice(0, -'.astro'.length);
  renderers.set(id, { ...(renderers.get(id) ?? shared), [key]: view });
}

export function renderersFor(id: SiteConfig['theme']) {
  return renderers.get(themeDirectory(id).slice(2)) ?? shared;
}
