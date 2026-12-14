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

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFormat = 'text' | 'json';

export interface LogConfig {
  level: LogLevel;
  format: LogFormat;
}

const LOG_LEVELS = new Set<string>(['debug', 'info', 'warn', 'error']);
const LOG_FORMATS = new Set<string>(['text', 'json']);

/** 校验并返回日志级别与格式配置；非法值启动期即抛错（fail-fast）。 */
export function resolveLogConfig(env: NodeJS.ProcessEnv = process.env): LogConfig {
  const rawLevel = (env.MELOS_LOG_LEVEL || env.LOG_LEVEL || 'info').trim().toLowerCase();
  const rawFormat = (env.MELOS_LOG_FORMAT || env.LOG_FORMAT || 'text').trim().toLowerCase();
  const errors: string[] = [];
  if (!LOG_LEVELS.has(rawLevel)) {
    errors.push(`无效的 MELOS_LOG_LEVEL="${rawLevel}"，仅支持 debug/info/warn/error`);
  }
  if (!LOG_FORMATS.has(rawFormat)) {
    errors.push(`无效的 MELOS_LOG_FORMAT="${rawFormat}"，仅支持 text/json`);
  }
  if (errors.length) throw new Error(errors.join('；'));
  return { level: rawLevel as LogLevel, format: rawFormat as LogFormat };
}
