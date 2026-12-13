import type { Runtime } from './runtime';
import { isPubliclyVisible, isScheduled, type Kind } from '../store/repo';
import { apiError, authenticate, requestIdOf } from './api';

const labels = { posts: '文章', moments: '动态', pages: '页面' };

export function authenticateContent(
  module: keyof typeof labels, request: Request, rt: Runtime, address: string,
  permission: Parameters<typeof authenticate>[3],
) {
  const auth = authenticate(request, rt, address, permission);
  if (!auth.ok || rt.repo.site().modules[module]) return auth;
  return { ok: false as const, response: apiError('not_found', labels[module] + '模块未启用', requestIdOf(request)) };
}

export function listContent(rt: Runtime, kind: Kind, request: Request, url: URL) {
  const status = url.searchParams.get('status') ?? 'all';
  const page = Number(url.searchParams.get('page') ?? 1);
  const limit = Number(url.searchParams.get('limit') ?? 20);
  if (!['all', 'draft', 'scheduled', 'published'].includes(status)) {
    return apiError('bad_request', 'status 仅支持 all、draft、scheduled、published', requestIdOf(request));
  }
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 50) {
    return apiError('bad_request', '分页参数无效', requestIdOf(request));
  }
  const now = Date.now();
  const entries = rt.repo.all(kind).filter(item =>
    status === 'all' || (status === 'draft' && item.meta.draft)
    || (status === 'scheduled' && isScheduled(item, now))
    || (status === 'published' && isPubliclyVisible(item, now)));
  return { items: entries.slice((page - 1) * limit, page * limit), page, limit, total: entries.length };
}
