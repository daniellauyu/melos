import type { APIRoute } from 'astro';
import { discoverable, discoveryItem } from '../../services/discovery';
import { getRuntime } from '../../services/runtime';

export const GET: APIRoute = async ({ locals }) => {
  locals.skipAnalytics = true;
  const rt = await getRuntime();
  const site = rt.repo.site();
  if (!site.modules.search) return new Response(null, { status: 404 });
  const items = discoverable(rt.repo, site, true).slice(0, 500).map((item) => {
    const view = discoveryItem(item, site);
    return {
      title: view.title,
      href: view.href,
      description: view.description,
      kind: item.kind,
      categories: item.meta.categories ?? [],
      tags: item.meta.tags ?? [],
      date: view.date,
    };
  });
  return Response.json({ items }, { headers: { 'Cache-Control': 'public, max-age=60' } });
};
