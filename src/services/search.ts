import type { StoredItem } from '../store/repo';
import { excerpt } from '../utils/markdown';
import { termCounts } from './discovery';

export const searchPageSize = 20;

export function searchHref(query = '', page = 1): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (page > 1) params.set('p', String(page));
  return params.size ? `/search?${params}` : '/search';
}

export function popularSearchTopics(items: StoredItem[]): string[] {
  const topics = new Map(termCounts(items, 'tags'));
  for (const [value, count] of termCounts(items, 'categories')) {
    topics.set(value, Math.max(count, topics.get(value) ?? 0));
  }
  const seen = new Set<string>();
  return [...topics].sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, 'zh'))
    .flatMap(([value]) => {
      const key = value.toLowerCase();
      if (!value || value.length > 100 || seen.has(key)) return [];
      seen.add(key);
      return [value];
    })
    .slice(0, 10);
}

export function searchContent(items: StoredItem[], query: string, requestedPage: number) {
  const needle = query.toLowerCase();
  const words = [...new Set(needle.split(/\s+/u))];
  const matches = query ? items.flatMap((item) => {
    const title = item.meta.title?.toLowerCase() ?? '';
    const topics = [...(item.meta.tags ?? []), ...(item.meta.categories ?? [])].map((value) => value.toLowerCase());
    const description = item.meta.description?.toLowerCase() ?? '';
    const body = item.body.toLowerCase();
    const scores = words.map((word) => {
      if (title.includes(word)) return 4;
      if (topics.some((topic) => topic.includes(word))) return 3;
      if (description.includes(word)) return 2;
      return body.includes(word) ? 1 : 0;
    });
    if (scores.includes(0)) return [];
    const bonus = title === needle ? 10 : title.includes(needle) ? 5 : 0;
    return [{ item, score: scores.reduce((sum, value) => sum + value, bonus) }];
  }).sort((a, b) => b.score - a.score) : [];
  const total = matches.length;
  const totalPages = Math.max(1, Math.ceil(total / searchPageSize));
  const page = Math.min(totalPages, Number.isSafeInteger(requestedPage) ? Math.max(1, requestedPage) : 1);
  return { total, totalPages, page, items: matches.slice((page - 1) * searchPageSize, page * searchPageSize).map(({ item }) => item) };
}

export function searchSummary(item: StoredItem, query: string, fallback: string): string {
  const words = query.toLowerCase().split(/\s+/u);
  const description = item.meta.description?.toLowerCase() ?? '';
  if (words.some((word) => description.includes(word))) return fallback;

  const body = excerpt(item.body, Number.MAX_SAFE_INTEGER);
  const lowerBody = body.toLowerCase();
  const match = [query.toLowerCase(), ...words].map((word) => lowerBody.indexOf(word)).find((index) => index >= 0);
  if (match === undefined) return fallback;
  const start = Math.max(0, match - 40);
  const end = start + 140;
  return `${start > 0 ? '…' : ''}${body.slice(start, end)}${end < body.length ? '…' : ''}`;
}

export function randomSearchPosts(posts: StoredItem[], excluded: string[], count = 6): StoredItem[] {
  const previous = new Set(excluded);
  const fresh = posts.filter(({ id }) => !previous.has(id));
  const shown = posts.filter(({ id }) => previous.has(id));
  const sample = (pool: StoredItem[], size: number) => {
    for (let index = 0; index < size; index++) {
      const next = index + Math.floor(Math.random() * (pool.length - index));
      [pool[index], pool[next]] = [pool[next]!, pool[index]!];
    }
    return pool.slice(0, size);
  };
  const freshCount = Math.min(count, fresh.length);
  return [...sample(fresh, freshCount), ...sample(shown, Math.min(count - freshCount, shown.length))];
}
