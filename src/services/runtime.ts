import { resolvePaths, trustProxy, type MelosPaths } from '../config';
import { bootstrapSite } from '../store/bootstrap';
import { Operations } from '../store/operations';
import { AccessLogs } from '../store/access-logs';
import { TelemetryStore } from '../store/telemetry';
import { TrafficGuard } from './traffic-policy';
import { watchContent } from '../store/watch';
import { ThemePackages } from '../store/theme-packages';
import { CommentStore } from '../store/comments';
import { ContentRepo } from '../store/repo';
import { StateStore } from '../store/state';
import { validateModuleDefs } from '../modules/registry';
import { FriendLinks } from './friend-links';
import { LoginGuard } from './login-guard';
import { OnlinePresence } from './presence';
import { FailureLimiter, WindowLimiter } from '../utils/security';

export interface Runtime {
  paths: MelosPaths;
  repo: ContentRepo;
  friendLinks: FriendLinks;
  state: StateStore;
  comments: CommentStore;
  themePackages: ThemePackages;
  operations: Operations;
  accessLogs: AccessLogs;
  telemetry: TelemetryStore;
  trafficGuard: TrafficGuard;
  presence: OnlinePresence;
  commentLimiter: WindowLimiter;
  likeLimiter: WindowLimiter;
  presenceLimiter: WindowLimiter;
  trackLimiter: WindowLimiter;
  adminLogin: LoginGuard;
  loginFailures: FailureLimiter;
  setupLimiter: WindowLimiter;
  apiLimiter: WindowLimiter;
  apiAuthLimiter: WindowLimiter;
  trustProxy: boolean;
}

let instance: Promise<Runtime> | undefined;
let shutdownBound = false;

/** 进程级单例：加载内容、安装状态与限流器。 */
export function getRuntime(): Promise<Runtime> {
  instance ??= (async () => {
    validateModuleDefs();
    const paths = resolvePaths();
    const state = new StateStore(paths.stateDir);
    await state.load();
    await bootstrapSite(paths.contentDir, state.isInstalled());
    const repo = new ContentRepo(paths.contentDir);
    await repo.load();
    const friendLinks = new FriendLinks(repo, paths.stateDir);
    await friendLinks.loadVisits().catch(() => undefined);
    friendLinks.start();
    const operations = new Operations(paths.stateDir, { flushIntervalMs: 1500 });
    const accessLogs = new AccessLogs(paths.stateDir, () => repo.site().accessLogRetentionDays);
    accessLogs.start();
    const telemetry = new TelemetryStore(paths.stateDir);
    if (!shutdownBound) {
      shutdownBound = true;
      for (const signal of ['SIGTERM', 'SIGINT'] as const) {
        process.once(signal, async () => {
          await Promise.allSettled([operations.flush(), friendLinks.flush(), accessLogs.flush(), telemetry.flush()]);
          // A listener suppresses Node's default exit. Let Astro dev own its own shutdown.
          if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
        });
      }
    }
    const reportWatcher = () => { void operations.log('reload-failed', 'warn').catch(() => undefined); };
    await watchContent(repo, paths.contentDir, reportWatcher);
    void operations.log('startup').catch(() => undefined);
    return {
      paths,
      repo,
      friendLinks,
      state,
      comments: new CommentStore(paths.contentDir),
      themePackages: new ThemePackages(paths.stateDir),
      operations,
      accessLogs,
      telemetry,
      trafficGuard: new TrafficGuard(),
      presence: new OnlinePresence(),
      commentLimiter: new WindowLimiter(5, 10 * 60_000),
      likeLimiter: new WindowLimiter(30, 10 * 60_000),
      presenceLimiter: new WindowLimiter(60, 10 * 60_000),
      trackLimiter: new WindowLimiter(120, 10 * 60_000),
      adminLogin: new LoginGuard(),
      // 已登录后的密码及两步验证设置保留独立限流
      loginFailures: new FailureLimiter(5, 15 * 60_000, 15 * 60_000),
      // 安装：每 IP 每 10 分钟最多 10 次
      setupLimiter: new WindowLimiter(10, 10 * 60_000),
      // API：每个 Token 每分钟 60 次；鉴权失败按 IP 每 10 分钟最多 30 次
      apiLimiter: new WindowLimiter(60, 60_000),
      apiAuthLimiter: new WindowLimiter(30, 10 * 60_000),
      trustProxy: trustProxy(),
    };
  })();
  instance.catch(() => {
    instance = undefined;
  });
  return instance;
}

/**
 * 解析客户端 IP；仅在 TRUST_PROXY=true 时读取 X-Forwarded-For。
 * 默认按单层反代（如宝塔 Nginx $proxy_add_x_forwarded_for）取最右侧追加项，防止客户端伪造左侧首项绕过限流；
 * 多层反代可通过环境变量 TRUST_PROXY_HOPS 指定受信任跳数。
 */
export function clientIp(
  request: Request,
  fallback: string | undefined,
  proxy: boolean,
  hops?: number,
): string {
  if (proxy) {
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 0) {
        const envHops = Number(process.env.TRUST_PROXY_HOPS ?? '1');
        const trustHops = Number.isFinite(hops) && hops! >= 1
          ? Math.floor(hops!)
          : Number.isFinite(envHops) && envHops >= 1
            ? Math.floor(envHops)
            : 1;
        const idx = Math.max(0, parts.length - trustHops);
        const picked = parts[idx];
        if (picked) return picked;
      }
    }
  }
  return fallback ?? 'unknown';
}
