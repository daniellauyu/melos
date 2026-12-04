import path from 'node:path';

export interface MelosPaths {
  contentDir: string;
  stateDir: string;
}

/** 仅读取非敏感部署参数，均有默认值。 */
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): MelosPaths {
  return {
    contentDir: path.resolve(cwd, env.CONTENT_DIR || './content'),
    stateDir: path.resolve(cwd, env.STATE_DIR || './state'),
  };
}

/** 是否信任反向代理传入的 X-Forwarded-For（仅在 Nginx 反代时设为 true）。 */
export function trustProxy(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TRUST_PROXY === 'true';
}
