import { resolvePaths, trustProxy, type MelosPaths } from '../config';
import { Operations } from '../store/operations';
import { watchContent } from '../store/watch';
import { ThemePackages } from '../store/theme-packages';
import { CommentStore } from '../store/comments';
import { ContentRepo } from '../store/repo';
import { StateStore } from '../store/state';
import { validateModuleDefs } from '../modules/registry';
import { FailureLimiter, WindowLimiter } from '../utils/security';

export interface Runtime {
  paths: MelosPaths;
  repo: ContentRepo;
  state: StateStore;
  comments: CommentStore;
  themePackages: ThemePackages;
  operations: Operations;
  commentLimiter: WindowLimiter;
  loginFailures: FailureLimiter;
  setupLimiter: WindowLimiter;
  apiLimiter: WindowLimiter;
  trustProxy: boolean;
}

let instance: Promise<Runtime> | undefined;

/** 进程级单例：加载内容、安装状态与限流器。 */
export function getRuntime(): Promise<Runtime> {
  instance ??= (async () => {
    validateModuleDefs();
    const paths = resolvePaths();
    const repo = new ContentRepo(paths.contentDir);
    await repo.load();
    const state = new StateStore(paths.stateDir);
    await state.load();
    const operations = new Operations(paths.stateDir);
    const reportWatcher = () => { void operations.log('reload-failed', 'warn').catch(() => undefined); };
    await watchContent(repo, paths.contentDir, reportWatcher);
    void operations.log('startup').catch(() => undefined);
    return {
      paths,
      repo,
      state,
      comments: new CommentStore(paths.contentDir),
      themePackages: new ThemePackages(paths.stateDir),
      operations,
      commentLimiter: new WindowLimiter(5, 10 * 60_000),
      // 登录：15 分钟内失败 5 次，锁定 15 分钟
      loginFailures: new FailureLimiter(5, 15 * 60_000, 15 * 60_000),
      // 安装：每 IP 每 10 分钟最多 10 次
      setupLimiter: new WindowLimiter(10, 10 * 60_000),
      // API：每个 Token 每分钟 60 次
      apiLimiter: new WindowLimiter(60, 60_000),
      trustProxy: trustProxy(),
    };
  })();
  instance.catch(() => {
    instance = undefined;
  });
  return instance;
}

/** 解析客户端 IP；仅在 TRUST_PROXY=true 时读取 X-Forwarded-For 首个地址。 */
export function clientIp(request: Request, fallback: string | undefined, proxy: boolean): string {
  if (proxy) {
    const xff = request.headers.get('x-forwarded-for');
    const first = xff?.split(',')[0]?.trim();
    if (first) return first;
  }
  return fallback ?? 'unknown';
}
