import type { APIRoute } from 'astro';
import { siteForTheme } from '../../schema';
import { parsePostSort, queryPostFeed } from '../../services/post-feed';
import { getRuntime } from '../../services/runtime';

export const GET: APIRoute = async ({ url, locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const site = siteForTheme(rt.repo.site());
  if (!site.modules.posts) {
    return Response.json({ error: '文章模块未启用' }, { status: 404 });
  }

  const requestedSort = parsePostSort(url.searchParams.get('sort'));
  const sort = !site.modules.analytics && (requestedSort === 'hot' || requestedSort === 'liked')
    ? 'latest'
    : requestedSort;
  const rawPage = Number(url.searchParams.get('page') ?? '1');
  const rawSize = Number(url.searchParams.get('size') ?? String(site.home.postsPerPage));
  const tag = (url.searchParams.get('tag') ?? '').trim();
  const category = (url.searchParams.get('category') ?? '').trim();

  const feed = await queryPostFeed(rt, site, {
    sort,
    page: Number.isFinite(rawPage) ? rawPage : 1,
    pageSize: Number.isFinite(rawSize) ? Math.max(1, Math.min(50, rawSize)) : site.home.postsPerPage,
    tag,
    category,
  });

  return new Response(JSON.stringify(feed), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
};
