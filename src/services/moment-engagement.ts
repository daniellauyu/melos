import type { SiteConfig } from '../schema';
import type { StoredItem } from '../store/repo';
import { publicThreads, resolveCommentAccess } from './comments';
import type { Runtime } from './runtime';

export interface MomentEngagement {
  likeCount?: number;
  liked?: boolean;
  commentCount?: number;
}

export async function loadMomentEngagement(
  rt: Runtime,
  site: SiteConfig,
  items: StoredItem[],
  request: Request,
  clientAddress: string,
  viewer?: string,
): Promise<Map<string, MomentEngagement>> {
  if (!items.length) return new Map();
  const [likes, comments] = await Promise.all([
    site.modules.analytics
      ? rt.operations.momentLikeStates(items.map(({ id }) => id), viewer).catch(() => new Map<string, { count: number; liked: boolean }>())
      : undefined,
    Promise.all(items.map(async (item) => {
      const access = resolveCommentAccess(rt, item.id, request, clientAddress, site);
      if (!('meta' in access) || !access.meta) return undefined;
      const entries = await rt.comments.list(item.id).catch(() => []);
      return publicThreads(entries).reduce((total, thread) => total + Number(!thread.entry.authorDeletion) + thread.replies.length, 0);
    })),
  ]);
  return new Map(items.map(({ id }, index) => [id, {
    likeCount: likes ? (likes.get(id)?.count ?? 0) : undefined,
    liked: likes?.get(id)?.liked,
    commentCount: comments[index],
  }]));
}
