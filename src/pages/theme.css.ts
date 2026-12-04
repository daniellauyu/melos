import type { APIRoute } from 'astro';
import { getRuntime } from '../services/runtime';
import { THEMES, getTheme } from '../themes/registry';

// 当前主题样式：切换主题后请求即返回新样式，无需重新构建。
export const GET: APIRoute = async () => {
  const rt = await getRuntime();
  const theme = getTheme(rt.repo.site().theme) ?? THEMES[0]!;
  return new Response(theme.css, {
    headers: {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': 'no-cache',
    },
  });
};
