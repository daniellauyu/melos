import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';

export interface MelosPaths {
  contentDir: string;
  stateDir: string;
}

/** 仅读取非敏感部署参数，均有默认值。 */
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): MelosPaths {
  // CLI、开发服务器和生产入口共用同一份本地路径，进程环境变量优先。
  let local: Record<string, string | undefined> = {};
  if (env === process.env && (!env.CONTENT_DIR || !env.STATE_DIR)) {
    try {
      local = parseEnv(readFileSync(path.join(cwd, '.env'), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return {
    contentDir: path.resolve(cwd, env.CONTENT_DIR || local.CONTENT_DIR || './content'),
    stateDir: path.resolve(cwd, env.STATE_DIR || local.STATE_DIR || './state'),
  };
}

/** 是否信任反向代理传入的 X-Forwarded-For（仅在 Nginx 反代时设为 true）。 */
export function trustProxy(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TRUST_PROXY === 'true';
}
