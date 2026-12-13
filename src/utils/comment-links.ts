import { commentIdSchema, commentTargetSchema } from '../schema/comments';

export function commentPermalink(path: string, id: string): string {
  return `${path}?${new URLSearchParams({ ci: id })}#${id}`;
}

export function commentReviewLink(query: URLSearchParams) {
  const target = commentTargetSchema.safeParse(query.get('target'));
  const id = commentIdSchema.safeParse(query.get('ci'));
  if (!target.success || !id.success) return undefined;
  const params = { target: target.data, ci: id.data };
  return {
    login: `/admin/login?${new URLSearchParams({ next: 'comment', ...params })}`,
    review: `/admin/comments?${new URLSearchParams({ status: 'all', ...params })}#${id.data}`,
  };
}
