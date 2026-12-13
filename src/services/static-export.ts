import type { SiteConfig } from '../schema';
import { sourceAssetFile, sourceAssetMedia } from '../schema/source-theme';
import { postListPath, sectionPath } from './permalinks';
import { MOMENT_PAGE_SIZE } from './discovery';
import { POST_SORT_TABS, postSortAvailable } from './post-feed';

// Accept exact manifest assets and direct children of declared asset directories.
export function isThemeAsset(assets: ReadonlySet<string>, path: string): boolean {
  if (!path.startsWith('/')) return false;
  const name = path.slice(1);
  const split = name.lastIndexOf('/');
  const file = name.slice(split + 1);
  const directory = name.slice(0, split);
  return (sourceAssetFile.test(file) && assets.has(name)) ||
    (split > 0 && !directory.includes('.') && sourceAssetMedia.test(file) && assets.has(directory));
}

export function listRoutes(site: SiteConfig, postCount: number, momentCount: number) {
  const routes = new Set(['/']);
  if (site.modules.moments) {
    const timeline = sectionPath(site, 'journals');
    routes.add(timeline);
    for (let page = 2; page <= Math.ceil(momentCount / MOMENT_PAGE_SIZE); page++) routes.add(timeline + '?p=' + page);
  }
  if (site.modules.posts) {
    const listing = postListPath(site);
    const homePages = site.home.postsPagination === 'numbered' ? Math.ceil(postCount / site.home.postsPerPage) : 1;
    for (const { key } of POST_SORT_TABS) {
      if (!postSortAvailable(key, site)) continue;
      for (const [base, count] of [['/', homePages], [listing, Math.ceil(postCount / site.post.listPageSize)]] as const) {
        for (let page = 1; page <= Math.max(1, count); page++) {
          const query = new URLSearchParams();
          if (key !== 'latest') query.set('sort', key);
          if (page > 1) query.set('page', String(page));
          routes.add(base + (query.size ? '?' + query : ''));
        }
      }
    }
  }
  return routes;
}

export function staticFilename(route: string, suffix: string) {
  const [path = '', query] = route.split('?');
  if (!query) {
    if (path === '/') return 'index.html';
    return path.endsWith(suffix) ? path.slice(1) : path.slice(1) + '/index.html';
  }
  const params = new URLSearchParams(query);
  const sort = params.get('sort');
  const page = params.get('p') ?? params.get('page');
  const stem = path === '/' ? 'index' : path.slice(1, -suffix.length);
  return stem + (sort ? '~sort-' + sort : '') + (page ? '~page-' + page : '') + (path === '/' ? '.html' : suffix);
}

// Only keep controls that can work without the HTTP service. Pagination uses normal links.
export function offlineMarkup(html: string) {
  return html
    .replace(/<nav class="cmt-(?:pager|sort)"[^>]*>[\s\S]*?<\/nav>/giu, '')
    .replace(/<dialog\b[^>]*\bdata-comment-remove-dialog\b[^>]*>[\s\S]*?<\/dialog>/giu, '')
    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/giu, '')
    .replace(/<script\b[^>]*\bsrc="\/(?:post-feed|comments|quick-search)\.js(?:\?[^"]*)?"[^>]*><\/script>/giu, '')
    .replace(/<dialog\b[^>]*id="melos-search-dialog"[^>]*>[\s\S]*?<\/dialog>/giu, '')
    .replace(/<button\b[^>]*\bdata-(?:open-friend-dialog|search-open|like-post|like-moment|comment-reply-btn|comment-like)\b[^>]*>[\s\S]*?<\/button>/giu, '')
    .replace(/\bhref="\/(?:admin|search|browse\/search|api\/random-post|api\/links\/random)(?:[/?#][^"]*)?"/gu, 'aria-hidden="true" hidden')
    .replace(/ data-comment-(?:submit-url|like-csrf|editor-csrf)="[^"]*"/gu, '')
    .replace(/ data-online-count(?:="[^"]*")?/gu, '')
    .replace(/<(script|style)\b[^>]*\bdata-melos-custom-head(?=[\s=>])[^>]*>[\s\S]*?<\/\1>/giu, '')
    .replace(/<(?:meta|link)\b[^>]*\bdata-melos-custom-head(?=[\s=>])[^>]*>/giu, '')
    .replace(/ data-analytics="1"/gu, ' data-analytics="0"');
}
