import type { APIRoute } from 'astro';
import { siteForTheme } from '../../schema';
import { clientIp, getRuntime } from '../../services/runtime';
import { requestOrigin } from '../../utils/security';
import { cleanTelemetryPath } from '../../store/telemetry';
import { isTelemetryBot } from '../../utils/telemetry-ua';

const MAX_BEAT_BODY = 16 * 1024;
const SID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/u;
const VID_PATTERN = /^[a-f0-9]{32}$/u;

const SILENT_204 = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

/**
 * 静默会话心跳接收接口：
 * 任何异常（跨站、Bot、限流、参数非法、模块关闭、管理员自身）一律回 204 No Content，
 * 杜绝接口成为探测探针；遵循 Sec-GPC: 1（先查离线地区再清空 IP 与匿名 vid）。
 */
export const POST: APIRoute = async ({ request, url, clientAddress, locals }) => {
  try {
    const rt = await getRuntime();
    if (!rt.state.isInstalled() || !siteForTheme(rt.repo.site()).modules.analytics) return SILENT_204();
    if (locals.hasAdminSession) return SILENT_204();
    const originHeader = request.headers.get('origin');
    if (!originHeader || originHeader !== requestOrigin(request, url, rt.trustProxy)) return SILENT_204();

    const ua = request.headers.get('user-agent') ?? '';
    if (isTelemetryBot(ua)) return SILENT_204();

    const raw = await request.text();
    if (!raw || raw.length > MAX_BEAT_BODY) return SILENT_204();

    const body = JSON.parse(raw) as Record<string, unknown>;
    const sid = typeof body.sid === 'string' ? body.sid : '';
    if (!SID_PATTERN.test(sid)) return SILENT_204();

    const vid = typeof body.vid === 'string' && VID_PATTERN.test(body.vid) ? body.vid : undefined;
    const path = typeof body.path === 'string' && body.path.trim() ? body.path : '/';
    const dwellMs = typeof body.dwellMs === 'number' && Number.isFinite(body.dwellMs) ? body.dwellMs : 0;
    const scrollDepth = typeof body.scrollDepth === 'number' ? body.scrollDepth : undefined;
    const end = body.end === true;
    const referrer = typeof body.referrer === 'string' ? body.referrer : request.headers.get('referer') ?? '';
    const navigation = typeof body.navigation === 'boolean' ? body.navigation : undefined;
    const pageViewId = typeof body.pageViewId === 'string' && SID_PATTERN.test(body.pageViewId) ? body.pageViewId : undefined;
    const sourceUrl = navigation && typeof body.from === 'string' ? URL.parse(body.from) : null;
    const sourcePath = sourceUrl?.origin === originHeader ? cleanTelemetryPath(sourceUrl.pathname) : undefined;
    const from = sourcePath && !/^\/(?:admin(?:-[a-f0-9]{36})?|api)(?:\/|$)/iu.test(sourcePath) ? sourcePath : undefined;
    const reload = body.reload === true;
    const gpc = request.headers.get('sec-gpc') === '1' || body.gpc === true;

    const ip = clientIp(request, clientAddress, rt.trustProxy);
    const siteHost = request.headers.get('host') ?? new URL(request.url).host;

    rt.telemetry.recordBeat({
      sid,
      vid,
      path,
      dwellMs,
      scrollDepth,
      end,
      ip,
      userAgent: ua,
      referrer,
      navigation,
      pageViewId,
      from,
      reload,
      siteHost,
      gpc,
    });
  } catch {
    // 任何解析或运行异常均静默返回 204
  }
  return SILENT_204();
};
