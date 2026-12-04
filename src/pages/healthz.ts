import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';

// 健康检查：不暴露任何配置、路径或凭证信息。
export const GET: APIRoute = async () => {
  await getRuntime();
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
};
