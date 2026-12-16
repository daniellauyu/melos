import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveLogConfig } from '../src/config';
import { httpLogLevel, logHttpRequest } from '../src/utils/logger';
import { cleanReferrerHost, isTelemetryBot, parseTelemetryClient, referrerLabel } from '../src/utils/telemetry-ua';
import { MAX_BEAT_MS, MAX_SESSION_MS, NEW_PER_HOUR_VISITOR, resolveTelemetryRange, SESSION_IDLE_MS, TelemetryStore } from '../src/store/telemetry';
import { buildLoginReport, buildSafeCsv, buildTelemetryOverview, formatDuration } from '../src/services/telemetry-report';

describe('结构化日志配置与 HTTP 访问日志', () => {
  it('校验 LOG_LEVEL 与 LOG_FORMAT，非法值启动期即报错', () => {
    expect(resolveLogConfig({})).toEqual({ level: 'info', format: 'text' });
    expect(resolveLogConfig({ MELOS_LOG_LEVEL: 'DEBUG', MELOS_LOG_FORMAT: 'JSON' })).toEqual({ level: 'debug', format: 'json' });
    expect(() => resolveLogConfig({ MELOS_LOG_LEVEL: 'verbose' })).toThrow('MELOS_LOG_LEVEL');
    expect(() => resolveLogConfig({ MELOS_LOG_FORMAT: 'xml' })).toThrow('MELOS_LOG_FORMAT');
  });

  it('按状态码与高频路径分级，强制剥离 query 参数防止泄露敏感令牌', () => {
    expect(httpLogLevel('/', 200)).toBe('info');
    expect(httpLogLevel('/missing', 404)).toBe('warn');
    expect(httpLogLevel('/boom', 503)).toBe('error');
    expect(httpLogLevel('/healthz', 200)).toBe('debug');
    expect(httpLogLevel('/api/beat', 204)).toBe('debug');
    expect(httpLogLevel('/healthz', 500)).toBe('error');

    const captured: Array<{ line: string; level: string }> = [];
    const sink = (line: string, level: string) => captured.push({ line, level });

    // info 级别下，/healthz 200 被过滤
    expect(logHttpRequest({ method: 'GET', path: '/healthz', status: 200, ms: 2, ip: '127.0.0.1' }, { config: { level: 'info', format: 'json' }, sink })).toBeNull();
    expect(captured).toHaveLength(0);

    // 强制剥离 ?token=secret，且 status=0 默认按 200 处理
    const line = logHttpRequest(
      { method: 'GET', path: '/admin/cli?token=super-secret-123', host: 'liuyude.com:443', status: 0, bytes: 128, ms: 15, ip: '116.228.12.34' },
      { config: { level: 'info', format: 'json' }, sink },
    );
    expect(line).not.toBeNull();
    expect(line).not.toContain('super-secret-123');
    const parsed = JSON.parse(line!);
    expect(parsed).toMatchObject({ level: 'info', method: 'GET', path: '/admin/cli', host: 'liuyude.com', status: 200, bytes: 128, ms: 15, ip: '116.228.12.34' });
  });
});

describe('UA、来路清洗与会话级埋点聚合', () => {
  it('翻页后沿用原会话，首次心跳即为离页时也可接续', () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-telemetry-'));
    try {
      const store = new TelemetryStore(dir, { startTimers: false });
      const at = Date.UTC(2026, 11, 14, 10);
      const userAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36';
      const beat = { sid: 'tab-session', ip: '127.0.0.1', userAgent };
      const stamp = (offset: number) => new Date(at + offset).toISOString();
      store.recordBeat({ ...beat, pageViewId: 'page-home-a', path: '/', nowMs: at, end: true, dwellMs: 5_000 });
      store.recordBeat({ ...beat, pageViewId: 'page-article', path: '/article', nowMs: at + 100, navigation: true, from: '/' });
      expect(store.readRange(at, at + 60_000)).toMatchObject([
        { entry: '/', pageCount: 2, userAgent, navigation: [
          { path: '/', at: stamp(0), leftAt: stamp(0) },
          { path: '/article', from: '/', at: stamp(100) },
        ] },
      ]);
      store.recordBeat({ ...beat, pageViewId: 'page-article', path: '/article', nowMs: at + 10_100, navigation: false, end: true, dwellMs: 10_000 });
      store.recordBeat({ ...beat, pageViewId: 'page-home-b', path: '/', nowMs: at + 11_000, navigation: true, from: '/article' });
      store.recordBeat({ ...beat, pageViewId: 'page-home-c', path: '/', nowMs: at + 11_100, navigation: true });
      expect(store.readRange(at, at + 60_000)).toMatchObject([
        {
          entry: '/', pageCount: 2, dwellMs: 15_000, pages: { '/': 5_000, '/article': 10_000 },
          navigation: [
            { path: '/', at: stamp(0), leftAt: stamp(0) },
            { path: '/article', from: '/', at: stamp(100), leftAt: stamp(10_100), dwellMs: 10_000 },
            { path: '/', from: '/article', at: stamp(11_000), leftAt: stamp(11_100), exitInferred: true },
            { path: '/', at: stamp(11_100) },
          ],
        },
      ]);
      store.recordBeat({ ...beat, pageViewId: 'page-reload', path: '/', nowMs: at + 12_000, navigation: true, from: '/', reload: true });
      const visits = store.readRange(at, at + 60_000)[0]?.navigation ?? [];
      expect(visits).toHaveLength(5);
      expect(visits[3]?.reload).toBeUndefined();
      expect(visits[4]).toMatchObject({ path: '/', from: '/', reload: true, at: stamp(12_000) });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('登录埋点写入失败只记录故障', () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-telemetry-'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      mkdirSync(join(dir, 'analytics'));
      writeFileSync(join(dir, 'analytics', 'sessions'), '');
      const store = new TelemetryStore(dir, { startTimers: false });
      expect(() => store.recordLogin({ ok: true, actor: 'admin', userAgent: '', ip: '127.0.0.1' })).not.toThrow();
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('逐次访问保存最高滚动深度，较低和无效数据不会覆盖已有值', () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-telemetry-depth-'));
    try {
      const store = new TelemetryStore(dir, { startTimers: false });
      const at = Date.UTC(2026, 11, 14, 10);
      const beat = { sid: 'tab-session', pageViewId: 'first-view', path: '/article', ip: '127.0.0.1', userAgent: 'Mozilla/5.0' };
      const visits = () => store.readRange(at, at + 60_000)[0]?.navigation;
      store.recordBeat({ ...beat, nowMs: at, scrollDepth: 0 });
      expect(visits()).toMatchObject([{ scrollDepth: 0 }]);
      store.recordBeat({ ...beat, nowMs: at + 15_000, scrollDepth: 30 });
      expect(visits()).toMatchObject([{ scrollDepth: 30 }]);
      store.recordBeat({ ...beat, nowMs: at + 30_000, scrollDepth: 50 });
      expect(visits()).toMatchObject([{ scrollDepth: 50 }]);
      store.recordBeat({ ...beat, nowMs: at + 31_000, scrollDepth: 200 });
      store.recordBeat({ ...beat, nowMs: at + 32_000, scrollDepth: 20, end: true });
      store.recordBeat({ ...beat, nowMs: at + 33_000, pageViewId: 'second-view', scrollDepth: 0, navigation: true });
      store.recordBeat({ ...beat, nowMs: at + 34_000, pageViewId: 'legacy-view', navigation: true });
      expect(visits()).toMatchObject([{ scrollDepth: 50 }, { scrollDepth: 0 }, { path: '/article' }]);
      expect(visits()?.[2]).not.toHaveProperty('scrollDepth');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('优先识别国内办公浏览器并清洗来路主机名', () => {
    expect(parseTelemetryClient('Mozilla/5.0 (iPhone) Mobile MicroMessenger/8.0 wxwork/4.1')).toEqual({
      device: 'mobile', browser: '企业微信', label: '手机 · 企业微信',
    });
    expect(parseTelemetryClient('Mozilla/5.0 (Macintosh) Chrome/130.0 Safari/537.36')).toEqual({
      device: 'desktop', browser: 'Chrome', label: '电脑 · Chrome',
    });
    expect(isTelemetryBot('Googlebot/2.1')).toBe(true);
    expect(isTelemetryBot('Mozilla/5.0 (Macintosh) Safari/605.1')).toBe(false);

    expect(cleanReferrerHost('https://www.google.com/search?q=secret-query', 'liuyude.com')).toBe('www.google.com');
    expect(cleanReferrerHost('https://liuyude.com/posts.html', 'liuyude.com')).toBe('');
    expect(referrerLabel('www.google.com')).toBe('搜索引擎');
    expect(referrerLabel('')).toBe('直接打开');
  });

  it('支持首跳落盘、停留封顶、30分钟切会话、小时限流、GPC 先查地区再清 IP 与优雅退出 flush', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'melos-telemetry-'));
    try {
      const store = new TelemetryStore(dir, { startTimers: false, salt: 'test-salt' });
      const t0 = Date.UTC(2026, 11, 14, 10, 0, 0);

      // 1. 首跳立刻落盘，后续心跳封顶（不能超 elapsed+5s 与 60s）
      expect(store.recordBeat({
        sid: 'sess_abcdef01', vid: '0123456789abcdef0123456789abcdef', path: '/archives/a.html?foo=1',
        dwellMs: 0, ip: '116.228.12.34', userAgent: 'Mozilla/5.0 Chrome/130.0', referrer: 'https://www.google.com/search?q=melos', nowMs: t0,
      })).toBe(true);
      expect(store.recordBeat({
        sid: 'sess_abcdef01', vid: '0123456789abcdef0123456789abcdef', path: '/archives/b.html',
        dwellMs: 999_999, ip: '116.228.12.34', userAgent: 'Mozilla/5.0 Chrome/130.0', nowMs: t0 + 15_000,
      })).toBe(true);

      // 2. 优雅退出 flush 将未 checkpoint 的 dirty 活跃会话写入磁盘
      await store.flush();
      const rows = store.readRange(t0 - 1000, t0 + 60_000);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        kind: 'visit', sid: 'sess_abcdef01', ip: '116.228.12.34', geo: '上海 · 电信', cc: 'CN',
        ref: 'www.google.com', entry: '/archives/a.html', pageCount: 2,
      });
      // 15s + 5s slack = 20_000ms（被正确封顶，而非 999_999）
      expect(rows[0]!.dwellMs).toBe(20_000);

      // 3. GPC=1 时：先离线查地区保留，再清空原始 IP 与 vid
      expect(store.recordBeat({
        sid: 'sess_gpc_0001', vid: 'fedcba9876543210fedcba9876543210', path: '/',
        dwellMs: 10_000, end: true, ip: '223.5.5.5', userAgent: 'Mozilla/5.0 Firefox/130.0', gpc: true, nowMs: t0 + 30_000,
      })).toBe(true);
      const gpcRow = store.readRange(t0, t0 + 60_000).find((r) => r.sid === 'sess_gpc_0001');
      expect(gpcRow).toMatchObject({ geo: '杭州 · 阿里', cc: 'CN', gpc: true });
      expect(gpcRow?.ip).toBeUndefined();
      expect(gpcRow?.vid).toBeUndefined();

      // 4. 超过 30 分钟空闲后，同 sid 算新会话
      expect(store.recordBeat({
        sid: 'sess_abcdef01', vid: '0123456789abcdef0123456789abcdef', path: '/about.html',
        dwellMs: 5000, end: true, ip: '116.228.12.34', userAgent: 'Mozilla/5.0 Chrome/130.0', nowMs: t0 + SESSION_IDLE_MS + 60_000,
      })).toBe(true);
      const twoSessions = store.readRange(t0 - 1000, t0 + SESSION_IDLE_MS + 120_000).filter((r) => r.sid === 'sess_abcdef01');
      expect(twoSessions).toHaveLength(2);

      // 5. 每小时新会话限流（超过 NEW_PER_HOUR_VISITOR 后静默返回 false）
      const spamVid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      let accepted = 0;
      for (let i = 0; i < NEW_PER_HOUR_VISITOR + 5; i++) {
        if (store.recordBeat({
          sid: `spam_sid_${String(i).padStart(4, '0')}`, vid: spamVid, path: '/', end: true,
          ip: '8.8.8.8', userAgent: 'Mozilla/5.0 Safari/605.1', nowMs: t0 + 1000 + i,
        })) accepted += 1;
      }
      expect(accepted).toBe(NEW_PER_HOUR_VISITOR);

      // 6. 单会话总停留封顶 4 小时
      const longSid = 'sess_long_cap01';
      let curMs = t0 + 2 * 3600_000;
      store.recordBeat({ sid: longSid, path: '/long', dwellMs: 0, ip: '8.8.8.8', userAgent: 'Mozilla/5.0 Chrome/130.0', nowMs: curMs });
      for (let i = 0; i < 300; i++) {
        curMs += MAX_BEAT_MS;
        store.recordBeat({ sid: longSid, path: '/long', dwellMs: MAX_BEAT_MS, ip: '8.8.8.8', userAgent: 'Mozilla/5.0 Chrome/130.0', nowMs: curMs });
      }
      await store.flush();
      const longRow = store.readRange(t0, curMs + 1000).find((r) => r.sid === longSid);
      expect(longRow?.dwellMs).toBe(MAX_SESSION_MS);

      // 7. 登录成败记录、报表聚合与安全 CSV 导出
      store.recordLogin({ ok: true, actor: 'admin', ip: '116.228.12.34', userAgent: 'Mozilla/5.0 Chrome/130.0', reason: 'password', nowMs: t0 + 5000 });
      for (let i = 0; i < 5; i++) {
        store.recordLogin({ ok: false, actor: `guest${i}`, ip: '8.8.8.8', userAgent: 'Mozilla/5.0 Chrome/130.0', reason: 'invalid-credentials', nowMs: t0 + 6000 + i * 1000 });
      }
      const all = store.readRange(t0 - 1000, curMs + 1000);
      const overview = buildTelemetryOverview(all, [], 7, 'Asia/Shanghai', curMs);
      expect(overview.visits).toBeGreaterThan(0);
      expect(overview.heat).toHaveLength(7);
      expect(overview.heat[0]).toHaveLength(24);
      expect(overview.geoDist.length).toBeGreaterThan(0);

      const loginReport = buildLoginReport(all, 7, 'Asia/Shanghai', curMs);
      expect(loginReport.okCount).toBe(1);
      expect(loginReport.failCount).toBe(5);
      expect(loginReport.failIps[0]).toMatchObject({ ip: '8.8.8.8', count: 5, accounts: 5, hot: true });

      expect(formatDuration(95_000)).toBe('1分35秒');
      const csv = buildSafeCsv(['公式', '普通'], [['=CMD()', 'a,b']]);
      expect(csv).toContain("'=CMD()");
      expect(csv).toContain('"a,b"');

      // 确认 JSONL 文件落盘格式正常
      const dayFile = join(dir, 'analytics', 'sessions', `${new Date(t0).getFullYear()}-${String(new Date(t0).getMonth() + 1).padStart(2, '0')}-${String(new Date(t0).getDate()).padStart(2, '0')}.jsonl`);
      expect(readFileSync(dayFile, 'utf8').trim().split('\n').length).toBeGreaterThan(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('resolveTelemetryRange 默认按站点时区当天零点起算，并兼容多天范围参数', () => {
    const nowMs = Date.parse('2026-12-16T13:36:05Z'); // 北京时间 2026-12-16 21:36:05
    const todayRange = resolveTelemetryRange(undefined, nowMs, 'Asia/Shanghai');
    expect(todayRange.key).toBe('today');
    expect(todayRange.fromMs).toBe(Date.parse('2026-12-15T16:00:00Z'));
    expect(todayRange.exportSuffix).toBe('today');

    const thirty = resolveTelemetryRange('30', nowMs, 'Asia/Shanghai');
    expect(thirty.key).toBe('30');
    expect(thirty.fromMs).toBe(nowMs - 30 * 86_400_000);
    expect(thirty.exportSuffix).toBe('30d');

    expect(resolveTelemetryRange('invalid', nowMs, 'Asia/Shanghai').key).toBe('today');
  });
});
