import type { APIRoute } from 'astro';
import { getRuntime } from '../../services/runtime';
import { exportContent } from '../../store/backup';

export const GET: APIRoute = async ({ locals }) => {
  if (!locals.admin) return new Response(null, { status: 401 });
  const rt = await getRuntime();
  try {
    const bytes = await rt.repo.withLock(() => exportContent(rt.paths.contentDir));
    const date = new Date().toISOString().slice(0, 10);
    return new Response(new Uint8Array(bytes), { headers: {
      'Content-Type': 'application/gzip',
      'Content-Disposition': `attachment; filename="melos-${date}.json.gz"`,
      'Cache-Control': 'private, no-store',
    } });
  } catch {
    return new Response('无法生成内容备份。请检查目录状态和备份大小。', { status: 422 });
  }
};
