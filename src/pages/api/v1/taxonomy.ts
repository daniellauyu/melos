import type { APIRoute } from 'astro';
import { apiError, authenticate, requestIdOf } from '../../../services/api';
import { categoryPostCounts, flattenCategoryTree, unmanagedPostCategories } from '../../../services/categories';
import { getRuntime } from '../../../services/runtime';
import { listTagsWithCounts } from '../../../services/tags';

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  if (!auth.ok) return auth.response;
  const site = rt.repo.site();
  if (!site.modules.taxonomy) return apiError('not_found', '分类和标签模块未启用', requestIdOf(request));
  const posts = site.modules.posts ? rt.repo.all('post') : [];
  const moments = site.modules.moments ? rt.repo.all('moment') : [];
  const counts = categoryPostCounts(posts);
  return Response.json({
    categories: flattenCategoryTree(site.categories).map((category) => ({
      ...category, ...(counts.get(category.item.name) ?? { total: 0, published: 0 }),
    })),
    unmanagedCategories: unmanagedPostCategories(site, posts),
    tags: listTagsWithCounts(posts, moments),
  }, { headers: { 'Cache-Control': 'no-store' } });
};
