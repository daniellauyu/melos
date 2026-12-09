import { defineMiddleware } from 'astro:middleware';
import { clientIp, getRuntime } from './services/runtime';
import { enabledModules, moduleFlags, moduleForPath } from './modules/registry';
import { csrfToken, readSession, SESSION_COOKIE } from './services/admin';
import { cliBrowserKeySchema } from './schema/cli';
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

function withSecurityHeaders(res: Response, brandAsset = false): Response {
  const headers = new Headers(res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const isBrandSvg = brandAsset && headers.get('Content-Type') === 'image/svg+xml';
  headers.set('Content-Security-Policy', isBrandSvg ? "default-src 'none'; sandbox" : CSP);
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
        return withSecurityHeaders(context.redirect('/admin/setup', 302));
      }
    } else if (pathname === '/admin/setup') {
      // 安装完成后：GET 跳登录，POST 返回 404（与 WordPress 行为一致）
      if (method === 'GET' || method === 'HEAD') return withSecurityHeaders(context.redirect('/admin/login', 302));
      return withSecurityHeaders(await notFound(rewrite));
    } else if (pathname !== '/admin/login') {
      const raw = context.cookies.get(SESSION_COOKIE)?.value;
      const session = readSession(rt.state, raw);
      if (!session || !raw) {
        const login = /^\/admin\/cli\/?$/u.test(pathname) && (method === 'GET' || method === 'HEAD')
          ? '/admin/login?next=cli' : '/admin/login';
        const browserKey = cliBrowserKeySchema.safeParse(context.url.searchParams.get('request'));
        const target = login.endsWith('next=cli') && browserKey.success ? `${login}&request=${browserKey.data}` : login;
        return withSecurityHeaders(context.redirect(target, 302));
      }
      context.locals.admin = { username: session.username, csrf: csrfToken(rt.state, raw) };
    }
  }

  // ---- 模块开关：关闭模块的路由直接返回 404，不输出内容 ----
  const site = rt.repo.site();
  const owner = moduleForPath(pathname);
  if (owner && !enabledModules(moduleFlags(site)).has(owner)) {
    return withSecurityHeaders(await notFound(rewrite));
  }

  // ---- 在线人数：公开页面请求前刷新 5 分钟滑动窗口（仅内存加盐哈希，不落盘 PII） ----
  if (
    method === 'GET' &&
    site.modules.analytics &&
    !/^\/(?:admin|api|_astro|branding|theme-assets)(?:\/|$)/u.test(pathname) &&
    !/\.(?:css|js|xml|txt|svg|png|jpg|jpeg|webp|ico|json)$/iu.test(pathname) &&
    context.request.headers.get('dnt') !== '1' &&
    !context.request.headers.get('sec-purpose')?.includes('prefetch')
  ) {
    rt.presence.touch(
      clientIp(context.request, context.clientAddress, rt.trustProxy),
      context.request.headers.get('user-agent') ?? '',
    );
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
      : pathname === '/admin/edit' || pathname === '/admin/content' || pathname === '/admin/tags' ? 'content-save'
      : pathname === '/admin/settings' || pathname === '/admin/extensions' || pathname === '/admin/categories' || pathname === '/admin/brand-upload' ? 'settings-save' : undefined;
    if (event) void rt.operations.log(event, res.status >= 400 ? 'warn' : 'info', res.status).catch(() => undefined);
  }
  if (method === 'GET' && res.status === 200 && site.modules.analytics && !context.locals.skipAnalytics &&
      !/^\/(?:admin|api|_astro)(?:\/|$)/u.test(pathname) &&
      res.headers.get('content-type')?.includes('text/html') && context.request.headers.get('dnt') !== '1' &&
      !context.request.headers.get('sec-purpose')?.includes('prefetch')) {
    let siteHost = context.url.hostname;
    try { siteHost = new URL(site.url).hostname; } catch { /* fallback */ }
    void rt.operations.visit(pathname.replace(/\/$/u, '') || '/', site.timezone, {
      ip: clientIp(context.request, context.clientAddress, rt.trustProxy),
      userAgent: context.request.headers.get('user-agent') ?? '',
      referer: context.request.headers.get('referer') ?? '',
      siteHost,
    }).catch(() => undefined);
  }
  return withSecurityHeaders(res, pathname.startsWith('/branding/'));
});
