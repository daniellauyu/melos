import type { APIRoute } from 'astro';
import { apiError, authenticate, mapError, requestIdOf } from '../../../../services/api';
import { getRuntime } from '../../../../services/runtime';
import { exportSyncSnapshot } from '../../../../store/sync-export';

export const GET: APIRoute = async ({ request, url, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;

  const requestId = requestIdOf(request);
  const logsParam = url.searchParams.get('logs');
  if (logsParam !== null && logsParam !== '0' && logsParam !== '1') {
    return apiError('validation_error', 'logs 参数仅支持 0 或 1', requestId);
  }

  try {
    await Promise.allSettled([rt.operations.flush(), rt.friendLinks.flush(), rt.accessLogs.flush()]);
    const site = rt.repo.site();
    const { buffer } = await exportSyncSnapshot(
      rt.paths.contentDir,
      rt.paths.stateDir,
      { title: site.title, url: site.url },
      { includeLogs: logsParam !== '0' },
    );
    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/gzip',
        'Content-Disposition': 'attachment; filename="melos-sync.json.gz"',
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId,
      },
    });
  } catch (err) {
    return mapError(err, requestId);
  }
};
