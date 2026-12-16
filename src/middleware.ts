import { adminHref, isAdminPath } from './utils/admin-path';
import { customHeadSources, readCustomHead } from './services/custom-head';
import { defineMiddleware } from 'astro:middleware';
import { clientIp, getRuntime } from './services/runtime';
import { commentsEnabled, enabledModules, moduleFlags, moduleForPath } from './modules/registry';
import { auditCandidate, recordAdminAudit } from './services/admin-audit';
import type { OperationDetails } from './store/operations';
import { csrfToken, readSession, SESSION_COOKIE } from './services/admin';
import { cliBrowserKeySchema } from './schema/cli';
import { classifyDevice } from './schema/analytics';
import { crawlerCandidate, verifiedCrawler } from './services/crawler-policy';
import { accessLogDetails } from './services/access-log-details';
import { logHttpRequest } from './utils/logger';
import { normalizeIp } from './utils/ip';
import { matchesIpOrCidr } from './services/traffic-policy';
import { searchCrawlerOf } from './schema/discovery';
import { isCrossOriginFormPost, isHttpsRequest, randomToken } from './utils/security';
import { legacyPublicRedirect, resolvePublicRoute, sectionPath, taxonomyPath } from './services/permalinks';
import { GUESTBOOK_ID } from './schema/comments';
import { commentReviewLink } from './utils/comment-links';
import { resolveCommentAccess } from './services/comments';
import { COMMENT_OWNER_COOKIE, commentOwnerCookieOptions, commentOwnerToken, newCommentOwnerToken } from './utils/comment-ownership';
import { MOMENT_LIKE_COOKIE, momentLikeCookieOptions, momentLikeToken } from './utils/moment-like';

const CSP = [
  "default-src 'self'",
  "img-src 'self' https: data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
];

const permalinkRenderers = new Set(['/posts', '/posts/[slug]', '/[slug]', '/moments', '/browse/[section]']);
const commentPageRoutes = new Set(['/posts/[slug]', '/moments/[id]', '/[slug]', '/comments/guestbook']);
const accessLogPaths = new Set(['/', '/search', '/browse/search', '/links', '/rss.xml', '/sitemap.xml', '/robots.txt', '/llms.txt', '/comments/guestbook']);

async function notFound(rewrite: (path: string) => Promise<Response>): Promise<Response> {
  const r = await rewrite('/404');
  return new Response(r.body, { status: 404, headers: r.headers });
}

function withSecurityHeaders(
  res: Response,
  brandAsset: boolean,
  sources?: ReturnType<typeof customHeadSources>,
  allowWasmEval = false,
): Response {
  const headers = new Headers(res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  if (!headers.has('Referrer-Policy')) headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  const isBrandSvg = brandAsset && headers.get('Content-Type') === 'image/svg+xml';
  const rules = CSP.map((rule) => {
    if (rule.startsWith('script-src ')) {
      const extras = [
        ...(allowWasmEval ? ["'wasm-unsafe-eval'"] : []),
        ...(sources?.scripts ?? []),
      ];
      return extras.length ? `${rule} ${extras.join(' ')}` : rule;
    }
    if (sources?.styles.length && rule.startsWith('style-src ')) return `${rule} ${sources.styles.join(' ')}`;
    return rule;
  });
  if (sources?.connections.length) rules.push(`connect-src 'self' ${sources.connections.join(' ')}`);
  headers.set('Content-Security-Policy', isBrandSvg ? "default-src 'none'; sandbox" : rules.join('; '));
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

export const onRequest = defineMiddleware(async (context, next) => {
  const startedAt = performance.now();
  const rt = await getRuntime();
  const requestedPath = context.url.pathname;
  const adminBase = rt.state.adminBase();
  const hiddenAdmin = adminBase !== undefined && isAdminPath(requestedPath, adminBase);
  const fixedAdmin = isAdminPath(requestedPath) || isAdminPath(context.routePattern);
  const adminRequest = hiddenAdmin || fixedAdmin;
  const pathname = (hiddenAdmin ? '/admin' + requestedPath.slice(adminBase.length) : requestedPath).replace(/\/$/u, '') || '/';
  if (hiddenAdmin) context.locals.adminBase = adminBase;
  const method = context.request.method;
  const site = rt.repo.site();
  if ((method === 'GET' || method === 'HEAD') && site.seo.indexnowEnabled && site.seo.indexnowKey && pathname === `/${site.seo.indexnowKey}.txt`) {
    return new Response(site.seo.indexnowKey, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
    });
  }
  const rewrite = (p: string) => context.rewrite(p);
  if (!adminRequest && !pathname.startsWith('/api/')) {
    context.locals.hasAdminSession = Boolean(readSession(rt.state, context.cookies.get(SESSION_COOKIE)?.value));
    if (context.locals.hasAdminSession) context.locals.adminBase = adminBase;
  }

  const auditPath = pathname;
  const publicRoute = !adminRequest && (method === 'GET' || method === 'HEAD')
    ? resolvePublicRoute(rt.repo, pathname) : undefined;
  if (site.customHead && !adminRequest && !context.locals.hasAdminSession && !pathname.startsWith('/api/')) {
    const isContent = Boolean(publicRoute?.item || context.routePattern === '/moments/[id]');
    context.locals.customHeadEntries = readCustomHead(site.customHead, isContent);
  }
  const personalizedMoments = site.modules.moments && site.modules.analytics && (
    publicRoute?.section === 'journals' || auditPath === '/moments' || context.routePattern === '/moments/[id]'
  );
  const auditable = auditCandidate(auditPath, method, context.url.searchParams.get('all') === '1');
  const policyScope = (hiddenAdmin || !rt.state.isInstalled()) && pathname === '/admin/login' && method === 'POST' ? 'login'
    : !adminRequest && pathname.startsWith('/api/') ? 'api'
    : !adminRequest && (method === 'GET' || method === 'HEAD') &&
      !/^\/(?:healthz|_astro|branding|theme-assets|theme-overrides|melos-source-themes)(?:\/|$)/u.test(pathname) &&
      !/\.(?:js|css|png|jpe?g|webp|svg|woff2?|ico)$/iu.test(pathname) ? 'public' : undefined;
  const userAgent = context.request.headers.get('user-agent') ?? '';
  const crawler = searchCrawlerOf(userAgent);
  const kind = crawler ? 'crawler'
    : classifyDevice(userAgent) === 'bot' || /^(?:undici|node|postmanruntime|axios|httpie)(?:[\s/]|$)/iu.test(userAgent)
      ? 'tool' : 'visitor';
  const bearer = policyScope === 'api' ? /^Bearer\s+(\S+)$/iu.exec(context.request.headers.get('authorization') ?? '')?.[1] : undefined;
  const trustedApi = bearer && (rt.state.verifyApiToken(bearer) || rt.state.cliCredential(bearer));
  const policy = site.trafficPolicy;
  const policyIp = clientIp(context.request, context.clientAddress, rt.trustProxy);
  const policyApplies = rt.state.isInstalled() && policyScope && !context.locals.hasAdminSession && !trustedApi;
  const baseline = policyApplies && (policy[policyScope].mode !== 'off' || policy.blockIps.length)
    ? rt.trafficGuard.evaluate(policyScope, policy, policyIp, kind !== 'visitor') : null;
  const crawlerPath = pathname === '/rss.xml' ? policy.crawlers.rss && site.modules.rss
    : pathname === '/' || Boolean(publicRoute && site.modules[publicRoute.module])
      || pathname === '/search' && site.modules.search
      || context.routePattern === '/moments/[id]' && site.modules.moments;
  const candidate = policyApplies && policyScope === 'public' && policy.crawlers.enabled && crawlerPath
    && !baseline?.status && !policy.allowIps.some(entry => matchesIpOrCidr(policyIp, entry))
    ? crawlerCandidate(policy.crawlers, context.request, crawler) : undefined;
  const crawlerDecision = candidate && !(candidate.mode !== 'observe' && crawler && await verifiedCrawler(crawler, policyIp))
    ? rt.trafficGuard.evaluateCrawler(policy, policyIp, candidate) : null;
  const decision = baseline?.status ? baseline : crawlerDecision ?? baseline;
  const analyticsEligible = () => site.modules.analytics && rt.state.isInstalled() && !adminRequest &&
    !context.locals.skipAnalytics &&
    !/^\/(?:api|admin|_astro)(?:\/|$)/iu.test(pathname) &&
    context.request.headers.get('dnt') !== '1' && context.request.headers.get('sec-gpc') !== '1' &&
    !context.request.headers.get('sec-purpose')?.includes('prefetch') &&
    context.request.headers.get('purpose') !== 'prefetch';
  function recordAccess(status: number, contentType?: string | null) {
    if (context.locals.accessLogRecorded) return;
    if (decision && policyScope) {
      const policyPath = policyScope === 'public' && (crawlerPath || accessLogPaths.has(pathname))
        && !/[\p{Cc}?#]/u.test(requestedPath)
        ? requestedPath.slice(0, 221) : undefined;
      const loggedMethod = method === 'GET' || method === 'HEAD' || method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE' ? method : 'OTHER';
      rt.accessLogs.record({ path: `/traffic/${policyScope}`, method: loggedMethod, status,
        durationMs: Math.round(performance.now() - startedAt), kind, crawler, policy: decision.action,
        policyRule: decision.rule, policyPath,
        ip: normalizeIp(policyIp) || undefined,
        userAgent: userAgent.slice(0, 8192) || undefined });
      if (decision.status !== null) {
        context.locals.accessLogRecorded = true;
        return;
      }
    }
    if (!analyticsEligible() || context.locals.hasAdminSession || context.locals.accessLogRecorded || (method !== 'GET' && method !== 'HEAD')) return;
    const known = accessLogPaths.has(pathname) ? pathname : publicRoute && !publicRoute.term ? publicRoute.path : undefined;
    const section = publicRoute?.term && publicRoute.section ? sectionPath(site, publicRoute.section) : undefined;
    const moment = context.routePattern === '/moments/[id]' ? '/moments/[id]' : undefined;
    if (!known && !section && !moment && !contentType?.includes('text/html') && status !== 500) return;
    const crawlerNotFound = kind === 'crawler' && status === 404 ? (pathname.slice(0, 180) || '/404') : undefined;
    const fallback = status >= 500 ? '/500' : status === 404 ? '/404' : status >= 400 ? '/4xx' : '/public';
    const path = known ?? section ?? (status < 400 ? moment : undefined) ?? crawlerNotFound ?? fallback;
    const ip = normalizeIp(clientIp(context.request, context.clientAddress, rt.trustProxy))
      ?? normalizeIp(context.clientAddress);
    const countedIp = kind === 'visitor' && method === 'GET' && status === 200
      && Boolean(contentType?.includes('text/html')) && /^Mozilla\//iu.test(userAgent);
    context.locals.accessLogRecorded = true;
    rt.accessLogs.record({
      path, method, status, durationMs: Math.round(performance.now() - startedAt), kind, crawler, countedIp,
      ...accessLogDetails(context.request, context.url, ip, rt.trustProxy),
    });
  }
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
    // An internal 404 rewrite leaves the original request responsible for the log.
    if (pathname !== '/404') recordAccess(response.status, response.headers.get('Content-Type'));
    const contentLength = Number(response.headers.get('Content-Length') ?? '0');
    logHttpRequest({
      method,
      path: pathname,
      host: context.request.headers.get('host') ?? context.url.host,
      status: response.status,
      bytes: Number.isFinite(contentLength) ? contentLength : 0,
      ms: performance.now() - startedAt,
      ip: clientIp(context.request, context.clientAddress, rt.trustProxy),
    });
    const entries = response.status === 200 && response.headers.get('Content-Type')?.includes('text/html')
      ? context.locals.customHeadEntries : undefined;
    const secured = withSecurityHeaders(
      response,
      pathname.startsWith('/branding/'),
      entries?.length ? customHeadSources(entries) : undefined,
      Boolean(context.locals.allowWasmEval),
    );
    if (!adminRequest && secured.headers.get('Content-Type')?.includes('text/html')) {
      secured.headers.append('Vary', 'Cookie');
      const regionSpecificComments = site.comment.blockedRegions.length > 0
        && (pathname === '/' || pathname === '/moments' || publicRoute?.section === 'journals');
      const listsComments = Boolean(publicRoute?.item) || commentPageRoutes.has(context.routePattern) || regionSpecificComments;
      if (context.locals.hasAdminSession || personalizedMoments || (commentsEnabled(site) && listsComments)) {
        secured.headers.set('Cache-Control', 'private, no-store');
      } else if (!secured.headers.has('Cache-Control')) {
        secured.headers.set('Cache-Control', 'no-cache');
      }
    }
    if (adminRequest) {
      secured.headers.set('Cache-Control', 'private, no-store');
      // Preserve Origin on same-origin HTTP form submissions without exposing the
      // private admin path to external sites.
      secured.headers.set('Referrer-Policy', 'same-origin');
      secured.headers.set('X-Robots-Tag', 'noindex, nofollow');
      const location = secured.headers.get('Location');
      if (location) secured.headers.set('Location', adminHref(context.locals, location));
    } else if (context.locals.hasAdminSession) {
      secured.headers.set('Referrer-Policy', 'no-referrer');
    }
    if (auditPath === '/comments/submit') secured.headers.set('Cache-Control', 'no-store');
    return secured;
  }

  if (fixedAdmin && rt.state.isInstalled() && !hiddenAdmin) {
    return finish(await notFound(rewrite));
  }

  if (decision?.status) {
    return finish(new Response(decision.status === 429 ? '请求过于频繁。' : '此请求已被访问策略拦截。', {
      status: decision.status,
      headers: { 'Cache-Control': 'private, no-store', ...(decision.status === 429 && { 'Retry-After': '60' }) },
    }));
  }

  // ---- 同源表单校验（兼容自托管多域名/IP 与 Nginx 反代） ----
  if (!pathname.startsWith('/api/v1/') && isCrossOriginFormPost(context.request, context.url, rt.trustProxy)) {
    return finish(new Response('禁止跨站表单提交。', { status: 403 }), 'cross-origin');
  }

  // ---- 后台门禁：首次安装向导与登录 ----
  if (adminRequest) {
    if (!rt.state.isInstalled()) {
      if (pathname !== '/admin/setup') {
        return finish(context.redirect('/admin/setup', 302), 'not-installed');
      }
    } else if (pathname === '/admin/setup') {
      return finish(await notFound(rewrite));
    } else if (pathname !== '/admin/login') {
      const raw = context.cookies.get(SESSION_COOKIE)?.value;
      const session = readSession(rt.state, raw);
      if (!session || !raw) {
        const login = /^\/admin\/cli\/?$/u.test(pathname) && (method === 'GET' || method === 'HEAD')
          ? '/admin/login?next=cli' : '/admin/login';
        const browserKey = cliBrowserKeySchema.safeParse(context.url.searchParams.get('request'));
        const target = login.endsWith('next=cli') && browserKey.success ? `${login}&request=${browserKey.data}` : login;
        const comment = auditPath === '/admin/comments' && (method === 'GET' || method === 'HEAD')
          ? commentReviewLink(context.url.searchParams) : undefined;
        return finish(context.redirect(comment?.login ?? target, 302), 'session-required');
      }
      context.locals.admin = { username: session.username, csrf: csrfToken(rt.state, raw) };
    }
  }

  // ---- 模块开关：关闭模块的路由直接返回 404，不输出内容 ----
  const owner = publicRoute?.module ?? moduleForPath(pathname);
  if (!adminRequest && !publicRoute && (method === 'GET' || method === 'HEAD')) {
    const legacyTarget = legacyPublicRedirect(rt.repo, pathname, context.url.search);
    if (legacyTarget) return finish(context.redirect(legacyTarget, 301));
  }
  if (!adminRequest && !publicRoute && auditPath !== '/browse/search' && permalinkRenderers.has(context.routePattern)) {
    return finish(await notFound(rewrite));
  }
  if (owner && !enabledModules(moduleFlags(site)).has(owner)) {
    return finish(await notFound(rewrite));
  }

  if (auditPath === '/browse/search' && (method === 'GET' || method === 'HEAD')) {
    return finish(context.redirect(`/search${context.url.search}`, 301));
  }

  if (method === 'GET' && personalizedMoments && !momentLikeToken(context.cookies.get(MOMENT_LIKE_COOKIE)?.value)) {
    context.cookies.set(MOMENT_LIKE_COOKIE, randomToken(), momentLikeCookieOptions(isHttpsRequest(context.request, context.url, rt.trustProxy)));
  }

  let internalUrl: URL | undefined;
  if (hiddenAdmin) {
    internalUrl = new URL(pathname, context.url);
    internalUrl.search = context.url.search;
  }
  if (publicRoute) {
    const section = publicRoute.section;
    let target = publicRoute.path;
    if (section === 'categories' || section === 'tags') {
      const term = context.url.searchParams.get('q')?.trim().slice(0, 100);
      if (term && !publicRoute.term) target = taxonomyPath(site, section, term);
    }

    // 历史文章别名仅在当前格式下跳转。全站格式只匹配当前配置。
    if ((publicRoute.item || publicRoute.categoryRedirect) && auditPath !== target) {
      return finish(context.redirect(`${target}${context.url.search}`, 301));
    }
    if (publicRoute.internal === '/posts' && pathname !== target) {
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
    const access = target ? resolveCommentAccess(rt, target, context.request, context.clientAddress, site) : undefined;
    if (access && 'meta' in access && access.meta) {
      context.cookies.set(
        COMMENT_OWNER_COOKIE,
        newCommentOwnerToken(),
        commentOwnerCookieOptions(isHttpsRequest(context.request, context.url, rt.trustProxy)),
      );
    }
  }

  if (method === 'GET' && site.modules.links && (pathname === '/' || publicRoute || commentPageRoutes.has(context.routePattern))
      && context.request.headers.get('dnt') !== '1' && !context.request.headers.get('sec-purpose')?.includes('prefetch')) {
    // Update before rendering so a direct referral to the links page sees the new order.
    rt.friendLinks.recordVisit(context.request.headers.get('referer'));
  }

  const analyticsRequest = analyticsEligible() && method === 'GET';
  function trackVisit() {
    let siteHost = context.url.hostname;
    try { siteHost = new URL(site.url).hostname; } catch { /* fallback */ }
    return rt.operations.visit(pathname.replace(/\/$/u, '') || '/', site.timezone, {
      ip: clientIp(context.request, context.clientAddress, rt.trustProxy),
      userAgent: context.request.headers.get('user-agent') ?? '',
      referer: context.request.headers.get('referer') ?? '',
      siteHost,
      dimensionPath: publicRoute?.term && publicRoute.section ? sectionPath(site, publicRoute.section) : publicRoute?.path ?? pathname,
    });
  }
  let visitRecorded = false;
  if (analyticsRequest && kind === 'visitor' && (pathname === '/' || Boolean(publicRoute && !publicRoute.term))) {
    await trackVisit().then(() => { visitRecorded = true; }).catch(() => undefined);
  }

  let res: Response;
  try { res = await next(internalUrl); }
  catch (error) {
    if (pathname !== '/404') recordAccess(500);
    if (auditable && (method !== 'GET' || context.locals.admin)) await audit(500, 'exception');
    else void rt.operations.log('request-failed', 'error', 500).catch(() => undefined);
    throw error;
  }
  const htmlPage = res.status === 200 && res.headers.get('content-type')?.includes('text/html');
  const discoveryResource = (pathname === '/rss.xml' || pathname === '/sitemap.xml') && (res.status === 200 || res.status === 304);
  if (analyticsRequest && (discoveryResource || htmlPage)) {
    const crawler = searchCrawlerOf(context.request.headers.get('user-agent') ?? '');
    if (discoveryResource || crawler) {
      void rt.operations.recordDiscovery({ path: pathname, status: res.status, crawler }, site.timezone).catch(() => undefined);
    }
  }
  if (!visitRecorded && analyticsRequest && htmlPage && kind === 'visitor') {
    void trackVisit().catch(() => undefined);
  }
  return finish(res);
});
