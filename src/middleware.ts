import { defineMiddleware } from 'astro:middleware';
import { clientIp, getRuntime } from './services/runtime';
import { commentsEnabled, enabledModules, moduleFlags, moduleForPath } from './modules/registry';
import { auditCandidate, recordAdminAudit } from './services/admin-audit';
import type { OperationDetails } from './store/operations';
import { csrfToken, readSession, SESSION_COOKIE } from './services/admin';
import { cliBrowserKeySchema } from './schema/cli';
import { isCrossOriginFormPost, isHttpsRequest } from './utils/security';
import { resolvePublicRoute, taxonomyPath } from './services/permalinks';
import { GUESTBOOK_ID } from './schema/comments';
import { resolveCommentAccess } from './services/comments';
import { COMMENT_OWNER_COOKIE, commentOwnerCookieOptions, commentOwnerToken, newCommentOwnerToken } from './utils/comment-ownership';

const CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
].join('; ');

const permalinkRenderers = new Set(['/posts/[slug]', '/[slug]', '/moments', '/browse/[section]']);
const commentPageRoutes = new Set(['/posts/[slug]', '/moments/[id]', '/[slug]', '/comments/guestbook']);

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
  const site = rt.repo.site();
  const rewrite = (p: string) => context.rewrite(p);
  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
  if (!isAdminPath && !pathname.startsWith('/api/')) {
    context.locals.hasAdminSession = Boolean(readSession(rt.state, context.cookies.get(SESSION_COOKIE)?.value));
  }

  const auditPath = pathname.replace(/\/$/u, '') || '/';
  const publicRoute = !isAdminPath && (method === 'GET' || method === 'HEAD')
    ? resolvePublicRoute(rt.repo, pathname) : undefined;
  const auditable = auditCandidate(auditPath, method, context.url.searchParams.get('all') === '1');
  async function audit(status: number, detail?: OperationDetails['detail']) {
    if (!auditable || (method === 'GET' && !context.locals.admin)) return;
    await recordAdminAudit(rt, {
      path: auditPath, pattern: context.routePattern, method, status,
      address: clientIp(context.request, context.clientAddress, rt.trustProxy),
      actor: context.locals.admin?.username, action: context.locals.auditAction, operation: context.locals.auditOperation,
      detail: detail ?? (context.locals.auditFormError ? 'form-error' : undefined),
    }).catch(() => console.error('[audit] Unable to persist an administrative operation.'));
  }
  async function finish(response: Response, detail?: OperationDetails['detail']) {
    await audit(response.status, detail);
    const secured = withSecurityHeaders(response, pathname.startsWith('/branding/'));
    if (!isAdminPath && secured.headers.get('Content-Type')?.includes('text/html')) {
      secured.headers.append('Vary', 'Cookie');
      const listsComments = Boolean(publicRoute?.item) || commentPageRoutes.has(context.routePattern);
      if (context.locals.hasAdminSession || (commentsEnabled(site) && listsComments)) {
        secured.headers.set('Cache-Control', 'private, no-store');
      } else if (!secured.headers.has('Cache-Control')) {
        secured.headers.set('Cache-Control', 'no-cache');
      }
    }
    if (auditPath === '/comments/submit') secured.headers.set('Cache-Control', 'no-store');
    return secured;
  }

  // ---- 同源表单校验（兼容自托管多域名/IP 与 Nginx 反代） ----
  if (!pathname.startsWith('/api/v1/') && isCrossOriginFormPost(context.request, context.url, rt.trustProxy)) {
    return finish(new Response('禁止跨站表单提交。', { status: 403 }), 'cross-origin');
  }

  // ---- 后台门禁：首次安装向导与登录 ----
  if (isAdminPath) {
    if (!rt.state.isInstalled()) {
      if (pathname !== '/admin/setup') {
        return finish(context.redirect('/admin/setup', 302), 'not-installed');
      }
    } else if (pathname === '/admin/setup') {
      // 安装完成后：GET 跳登录，POST 返回 404（与 WordPress 行为一致）
      if (method === 'GET' || method === 'HEAD') return finish(context.redirect('/admin/login', 302));
      return finish(await notFound(rewrite));
    } else if (pathname !== '/admin/login') {
      const raw = context.cookies.get(SESSION_COOKIE)?.value;
      const session = readSession(rt.state, raw);
      if (!session || !raw) {
        const login = /^\/admin\/cli\/?$/u.test(pathname) && (method === 'GET' || method === 'HEAD')
          ? '/admin/login?next=cli' : '/admin/login';
        const browserKey = cliBrowserKeySchema.safeParse(context.url.searchParams.get('request'));
        const target = login.endsWith('next=cli') && browserKey.success ? `${login}&request=${browserKey.data}` : login;
        return finish(context.redirect(target, 302), 'session-required');
      }
      context.locals.admin = { username: session.username, csrf: csrfToken(rt.state, raw) };
    }
  }

  // ---- 模块开关：关闭模块的路由直接返回 404，不输出内容 ----
  const owner = publicRoute?.module ?? moduleForPath(pathname);
  if (!publicRoute && permalinkRenderers.has(context.routePattern) && auditPath !== '/browse/search') {
    return finish(await notFound(rewrite));
  }
  if (owner && !enabledModules(moduleFlags(site)).has(owner)) {
    return finish(await notFound(rewrite));
  }

  let internalUrl: URL | undefined;
  if (publicRoute) {
    const section = publicRoute.section;
    let target = publicRoute.path;
    if (section === 'categories' || section === 'tags') {
      const term = context.url.searchParams.get('q')?.trim().slice(0, 100);
      if (term && !publicRoute.term) target = taxonomyPath(site, section, term);
    }

    // 历史文章别名仅在当前格式下跳转。全站格式只匹配当前配置。
    if (publicRoute.item && auditPath !== target) {
      return finish(context.redirect(`${target}${context.url.search}`, 301));
    }

    context.locals.permalinkPath = target;
    context.locals.permalinkTerm = publicRoute.term;
    if (publicRoute.internal !== pathname) {
      internalUrl = new URL(publicRoute.internal, context.url);
      internalUrl.search = context.url.search;
    }
  }

  if (
    method === 'GET' && commentsEnabled(site) && (publicRoute?.item || commentPageRoutes.has(context.routePattern)) &&
    !commentOwnerToken(context.cookies.get(COMMENT_OWNER_COOKIE)?.value)
  ) {
    const { slug = '', id = '' } = context.params;
    const target = publicRoute?.item?.id ?? (context.routePattern === '/comments/guestbook' ? GUESTBOOK_ID
      : context.routePattern === '/moments/[id]' ? id
      : rt.repo.findBySlug(context.routePattern === '/posts/[slug]' ? 'post' : 'page', slug)?.item.id);
    if (target && resolveCommentAccess(rt, target, context.request, context.clientAddress, site).status === 'open') {
      context.cookies.set(
        COMMENT_OWNER_COOKIE,
        newCommentOwnerToken(),
        commentOwnerCookieOptions(isHttpsRequest(context.request, context.url, rt.trustProxy)),
      );
    }
  }

  // ---- 在线人数：公开页面请求前刷新 5 分钟滑动窗口（仅内存加盐哈希，不落盘 PII） ----
  if (
    method === 'GET' &&
    site.modules.analytics &&
    !/^\/(?:admin|api|_astro|branding|theme-assets)(?:\/|$)/u.test(pathname) &&
    (publicRoute || !/\.(?:css|js|xml|txt|svg|png|jpg|jpeg|webp|ico|json)$/iu.test(pathname)) &&
    context.request.headers.get('dnt') !== '1' &&
    !context.request.headers.get('sec-purpose')?.includes('prefetch')
  ) {
    rt.presence.touch(
      clientIp(context.request, context.clientAddress, rt.trustProxy),
      context.request.headers.get('user-agent') ?? '',
    );
  }

  let res: Response;
  try { res = await next(internalUrl); }
  catch (error) {
    if (auditable && (method !== 'GET' || context.locals.admin)) await audit(500, 'exception');
    else void rt.operations.log('request-failed', 'error', 500).catch(() => undefined);
    throw error;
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
  return finish(res);
});
