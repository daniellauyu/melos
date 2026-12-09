import type { APIRoute } from 'astro';
import { getRuntime } from '../../services/runtime';
import { formatOperationLog } from '../../store/operations';

export const GET: APIRoute = async ({ locals, url }) => {
  if (!locals.admin) return new Response(null, { status: 401 });
  const requested = Number(url.searchParams.get('limit') ?? 100);
  const limit = [20, 100, 200, 500].includes(requested) ? requested : 100;
  const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' };
  try {
    const operations = (await getRuntime()).operations;
    const level = url.searchParams.get('level');
    const matches = (record: { level: string }) => !['info', 'warn', 'error'].includes(level ?? '') || record.level === level;
    if (url.searchParams.get('all') === '1') {
      const iterator = operations.allLogs();
      let item = await iterator.next();
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          while (!item.done) {
            const record = item.value;
            item = await iterator.next();
            if (matches(record)) {
              controller.enqueue(encoder.encode(formatOperationLog(record) + '\n'));
              return;
            }
          }
          controller.close();
        },
        async cancel() { await iterator.return(undefined); },
      });
      return new Response(body, { headers: { ...headers, 'Content-Disposition': 'attachment; filename="melos-log.txt"' } });
    }
    const records = await operations.logs();
    return new Response(records.filter(matches).slice(-limit).reverse().map(formatOperationLog).join('\n'), { headers });
  } catch {
    return new Response('日志暂时无法读取。', { status: 503, headers });
  }
};
