import { resolveLogConfig, type LogConfig, type LogLevel } from '../config';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const QUIET_PATHS = new Set(['/healthz', '/api/presence', '/api/beat']);

export interface HttpLogEntry {
  method: string;
  /** 仅允许 pathname；传入带 query 的路径也会被强制剥离，严禁泄露查询参数。 */
  path: string;
  host?: string;
  status?: number;
  bytes?: number;
  ms: number;
  ip: string;
}

export type LogSink = (line: string, level: LogLevel) => void;

let cachedConfig: LogConfig | null = null;

function activeConfig(): LogConfig {
  if (!cachedConfig) cachedConfig = resolveLogConfig(process.env);
  return cachedConfig;
}

/** 仅用于测试重置缓存配置。 */
export function resetLogConfigCache(): void {
  cachedConfig = null;
}

export function stripPathQuery(rawPath: string): string {
  const idx = rawPath.indexOf('?');
  const clean = idx >= 0 ? rawPath.slice(0, idx) : rawPath;
  return clean.replace(/[\r\n\t\u0000-\u001f]/gu, '') || '/';
}

export function stripHostPort(rawHost?: string | null): string {
  if (!rawHost) return '';
  const trimmed = rawHost.trim().replace(/[\r\n\t\u0000-\u001f]/gu, '');
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']');
    return end >= 0 ? trimmed.slice(0, end + 1) : trimmed;
  }
  const idx = trimmed.indexOf(':');
  return idx >= 0 ? trimmed.slice(0, idx) : trimmed;
}

/** 根据状态码与路径决定日志级别：5xx error、4xx warn、高频探活/心跳成功降 debug、其余 info。 */
export function httpLogLevel(pathname: string, status: number): LogLevel {
  if (status >= 500) return 'error';
  if (status >= 400) return 'warn';
  if (QUIET_PATHS.has(pathname)) return 'debug';
  return 'info';
}

export function formatHttpLogLine(
  entry: HttpLogEntry,
  level: LogLevel,
  format: LogConfig['format'],
  now: Date = new Date(),
): string {
  const status = entry.status && entry.status > 0 ? entry.status : 200;
  const path = stripPathQuery(entry.path);
  const host = stripHostPort(entry.host);
  const bytes = Math.max(0, Math.round(entry.bytes ?? 0));
  const ms = Math.max(0, Math.round(entry.ms));
  const ip = (entry.ip || 'unknown').replace(/[\r\n\t\u0000-\u001f]/gu, '');
  const time = now.toISOString();

  if (format === 'json') {
    return JSON.stringify({
      time,
      level,
      msg: 'http',
      method: entry.method,
      path,
      ...(host && { host }),
      status,
      bytes,
      ms,
      ip,
    });
  }

  const hostPart = host ? ` host=${host}` : '';
  return `${time} ${level.toUpperCase()} http method=${entry.method} path=${path}${hostPart} status=${status} bytes=${bytes} ms=${ms} ip=${ip}`;
}

const defaultSink: LogSink = (line, level) => {
  if (process.env.VITEST) return;
  const stream = level === 'error' ? process.stderr : process.stdout;
  stream.write(line + '\n');
};

/** 写入结构化 HTTP 访问日志（白名单字段，不记录 query/header/body/4xx 响应体）。 */
export function logHttpRequest(
  entry: HttpLogEntry,
  options?: { config?: LogConfig; sink?: LogSink; now?: Date },
): string | null {
  const config = options?.config ?? activeConfig();
  const status = entry.status && entry.status > 0 ? entry.status : 200;
  const path = stripPathQuery(entry.path);
  const level = httpLogLevel(path, status);
  if (LEVEL_RANK[level] < LEVEL_RANK[config.level]) return null;
  const line = formatHttpLogLine({ ...entry, path, status }, level, config.format, options?.now);
  (options?.sink ?? defaultSink)(line, level);
  return line;
}
