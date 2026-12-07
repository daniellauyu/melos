import { defineMiddleware } from 'astro:middleware';
import { getRuntime } from './services/runtime';
import { enabledModules, moduleFlags, moduleForPath } from './modules/registry';
import { csrfToken, readSession, SESSION_COOKIE } from './services/admin';
import { isCrossOriginFormPost } from './utils/security';

const CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
].join('; ');

async function notFound(rewrite: (path: string) => Promise<Response>): Promise<Response> {
  const r = await rewrite('/404');
  return new Response(r.body, { status: 404, headers: r.headers });
}

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Content-Security-Policy', CSP);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export const onRequest = defineMiddleware(async (context, next) => {
  const rt = await getRuntime();
  const { pathname } = context.url;
  const method = context.request.method;
  const rewrite = (p: string) => context.rewrite(p);

  // ---- 同源表单校验（兼容自托管多域名/IP 与 Nginx 反代） ----
  if (!pathname.startsWith('/api/v1/') && isCrossOriginFormPost(context.request, context.url, rt.trustProxy)) {
    return withSecurityHeaders(new Response('禁止跨站表单提交。', { status: 403 }));
  }

  // ---- 后台门禁：首次安装向导与登录 ----
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    if (!rt.state.isInstalled()) {
      if (pathname !== '/admin/setup') {
        return context.redirect('/admin/setup', 302);
      }
    } else if (pathname === '/admin/setup') {
      // 安装完成后：GET 跳登录，POST 返回 404（与 WordPress 行为一致）
      if (method === 'GET' || method === 'HEAD') return context.redirect('/admin/login', 302);
      return notFound(rewrite);
    } else if (pathname !== '/admin/login') {
      const raw = context.cookies.get(SESSION_COOKIE)?.value;
      const session = readSession(rt.state, raw);
      if (!session || !raw) return context.redirect('/admin/login', 302);
      context.locals.admin = { username: session.username, csrf: csrfToken(rt.state, raw) };
    }
  }

  // ---- 模块开关：关闭模块的路由直接返回 404，不输出内容 ----
  const site = rt.repo.site();
  const owner = moduleForPath(pathname);
  if (owner && !enabledModules(moduleFlags(site)).has(owner)) {
    return withSecurityHeaders(await notFound(rewrite));
  }

  let res: Response;
  try { res = await next(); }
  catch (error) {
    void rt.operations.log('request-failed', 'error', 500).catch(() => undefined);
    throw error;
  }
  if (method === 'POST' && pathname.startsWith('/admin/')) {
    const event = pathname === '/admin/login' ? 'login'
      : pathname === '/admin/comments' ? 'comment-moderation'
      : pathname.startsWith('/admin/theme') ? 'theme-change'
      : pathname === '/admin/edit' || pathname === '/admin/content' ? 'content-save'
      : pathname === '/admin/settings' || pathname === '/admin/extensions' ? 'settings-save' : undefined;
    if (event) void rt.operations.log(event, res.status >= 400 ? 'warn' : 'info', res.status).catch(() => undefined);
  }
  if (method === 'GET' && res.status === 200 && site.modules.analytics && !context.locals.skipAnalytics &&
      !/^\/(?:admin|api|_astro)(?:\/|$)/u.test(pathname) &&
      res.headers.get('content-type')?.includes('text/html') && context.request.headers.get('dnt') !== '1' &&
      !context.request.headers.get('sec-purpose')?.includes('prefetch')) {
    void rt.operations.visit(pathname.replace(/\/$/u, '') || '/', site.timezone).catch(() => undefined);
  }
  return withSecurityHeaders(res);
});
