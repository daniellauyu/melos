import { contentPath } from '../../services/permalinks';
import { randomInt } from 'node:crypto';
import type { APIRoute } from 'astro';
import { getRuntime } from '../../services/runtime';

export const GET: APIRoute = async ({ url }) => {
  const { repo } = await getRuntime();
  const headers = { 'Cache-Control': 'no-store' };
  const site = repo.site();
  const posts = site.modules.posts ? repo.published('post') : [];
  if (posts.length === 0) return new Response('目前没有可浏览的文章。', { status: 404, headers });

  const paths = posts.map((post) => contentPath(post, site));
  const from = url.searchParams.get('from');
  const candidates = paths.length > 1 ? paths.filter((path) => path !== from) : paths;
  return new Response(null, {
    status: 302,
    headers: { ...headers, Location: candidates[randomInt(candidates.length)]! },
  });
};
