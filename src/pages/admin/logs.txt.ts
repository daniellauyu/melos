import type { APIRoute } from 'astro';
import { getRuntime } from '../../services/runtime';

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.admin) return new Response(null, { status: 401 });
  const requested = Number(url.searchParams.get('limit') ?? 100);
  const limit = [20, 100, 200, 500].includes(requested) ? requested : 100;
  try {
    const records = await (await getRuntime()).operations.logs();
    const level = url.searchParams.get('level');
    const text = records.filter((record) => !['info', 'warn', 'error'].includes(level ?? '') || record.level === level).slice(-limit).reverse().map(({ at, level, event, status }) =>
      `${at}  ${level.toUpperCase()}  ${event}${status ? `  ${status}` : ''}`).join('\n');
    return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' } });
  } catch {
    return new Response('日志暂时无法读取。', { status: 503 });
  }
};
