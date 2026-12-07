import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { hashPassword, verifyPassword } from '../utils/password';
import { hmacHex, randomToken, safeEqual, sha256Hex } from '../utils/security';
import { atomicWrite } from './fs';

/**
 * 安装状态与凭证（位于 STATE_DIR，不进入 content/、Git 或导出包）。
 * 只保存哈希与密钥，不保存明文管理员密码或 API Token。
 */
interface StateFile {
  version: 1;
  installedAt: string;
  username: string;
  passwordHash: string;
  sessionSecret: string;
  apiTokenHash: string;
}

export interface SmtpSecretConfig {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  fromName: string;
  password: string;
}

export interface MediaSecretConfig {
  provider: 'external' | 'easyimage';
  endpoint: string;
  token: string;
}

export interface IntegrationSecrets {
  smtp: SmtpSecretConfig;
  media: MediaSecretConfig;
}

const DEFAULT_SECRETS: IntegrationSecrets = {
  smtp: {
    enabled: false,
    host: '',
    port: 465,
    secure: true,
    username: '',
    fromName: '',
    password: '',
  },
  media: {
    provider: 'external',
    endpoint: '',
    token: '',
  },
};

export interface IdempotencyRecord {
  requestHash: string;
  status: number;
  body: string;
}

const API_TOKEN_PREFIX = 'mlt_';

export class StateStore {
  private state: StateFile | null = null;
  private idempotency: Record<string, IdempotencyRecord> = {};
  private secrets: IntegrationSecrets = structuredClone(DEFAULT_SECRETS);
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir: string) {}

  private get stateFile(): string {
    return path.join(this.dir, 'state.json');
  }

  private get idempotencyFile(): string {
    return path.join(this.dir, 'idempotency.json');
  }

  private get secretsFile(): string {
    return path.join(this.dir, 'secrets.json');
  }

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    try {
      this.state = JSON.parse(await readFile(this.stateFile, 'utf8')) as StateFile;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.state = null;
    }
    try {
      this.idempotency = JSON.parse(await readFile(this.idempotencyFile, 'utf8')) as Record<string, IdempotencyRecord>;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.idempotency = {};
    }
    try {
      const parsed = JSON.parse(await readFile(this.secretsFile, 'utf8')) as Partial<IntegrationSecrets>;
      this.secrets = {
        smtp: { ...DEFAULT_SECRETS.smtp, ...(parsed.smtp ?? {}) },
        media: { ...DEFAULT_SECRETS.media, ...(parsed.media ?? {}) },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.secrets = structuredClone(DEFAULT_SECRETS);
    }
  }

  isInstalled(): boolean {
    return this.state !== null;
  }

  username(): string | null {
    return this.state?.username ?? null;
  }

  /** 完成安装：保存用户名、密码哈希、会话密钥与 API Token 哈希。返回一次性明文 Token。 */
  async install(username: string, password: string): Promise<string> {
    if (this.state) throw new Error('已安装');
    const token = `${API_TOKEN_PREFIX}${randomToken(32)}`;
    const next: StateFile = {
      version: 1,
      installedAt: new Date().toISOString(),
      username,
      passwordHash: hashPassword(password),
      sessionSecret: randomToken(48),
      apiTokenHash: sha256Hex(token),
    };
    await this.save(next);
    return token;
  }

  verifyLogin(username: string, password: string): boolean {
    if (!this.state) return false;
    const userOk = safeEqual(username, this.state.username);
    // 始终执行一次哈希校验，避免通过耗时区分用户名是否存在。
    const pwOk = verifyPassword(password, this.state.passwordHash);
    return userOk && pwOk;
  }

  /** 重置密码（管理员本地命令使用）；同时轮换会话密钥使既有会话失效。 */
  async resetPassword(password: string): Promise<void> {
    if (!this.state) throw new Error('尚未安装');
    await this.save({
      ...this.state,
      passwordHash: hashPassword(password),
      sessionSecret: randomToken(48),
    });
  }

  /** 轮换 API Token，返回新的明文（仅此一次显示）。 */
  async rotateApiToken(): Promise<string> {
    if (!this.state) throw new Error('尚未安装');
    const token = `${API_TOKEN_PREFIX}${randomToken(32)}`;
    await this.save({ ...this.state, apiTokenHash: sha256Hex(token) });
    return token;
  }

  verifyApiToken(token: string): boolean {
    if (!this.state || !token.startsWith(API_TOKEN_PREFIX)) return false;
    return safeEqual(sha256Hex(token), this.state.apiTokenHash);
  }

  sessionSignature(payload: string): string {
    if (!this.state) throw new Error('尚未安装');
    return hmacHex(this.state.sessionSecret, payload);
  }

  // ---------- 敏感集成凭证（SMTP / 图床，仅存于 STATE_DIR） ----------

  getSmtpPublic() {
    const { password, ...pub } = this.secrets.smtp;
    return { ...pub, hasPassword: password.length > 0 };
  }

  async saveSmtp(patch: Omit<SmtpSecretConfig, 'password'> & { password?: string; clearPassword?: boolean }): Promise<void> {
    return this.withLock(async () => {
      const nextPassword = patch.clearPassword
        ? ''
        : patch.password && patch.password.length > 0
          ? patch.password
          : this.secrets.smtp.password;
      this.secrets = {
        ...this.secrets,
        smtp: {
          enabled: patch.enabled,
          host: patch.host,
          port: patch.port,
          secure: patch.secure,
          username: patch.username,
          fromName: patch.fromName,
          password: nextPassword,
        },
      };
      await mkdir(this.dir, { recursive: true });
      await atomicWrite(this.secretsFile, JSON.stringify(this.secrets, null, 2));
    });
  }

  getMediaPublic() {
    const { token, ...pub } = this.secrets.media;
    return { ...pub, hasToken: token.length > 0 };
  }

  async saveMedia(patch: Omit<MediaSecretConfig, 'token'> & { token?: string; clearToken?: boolean }): Promise<void> {
    return this.withLock(async () => {
      const nextToken = patch.clearToken
        ? ''
        : patch.token && patch.token.length > 0
          ? patch.token
          : this.secrets.media.token;
      this.secrets = {
        ...this.secrets,
        media: {
          provider: patch.provider,
          endpoint: patch.endpoint,
          token: nextToken,
        },
      };
      await mkdir(this.dir, { recursive: true });
      await atomicWrite(this.secretsFile, JSON.stringify(this.secrets, null, 2));
    });
  }

  // ---------- 幂等记录 ----------

  getIdempotency(key: string): IdempotencyRecord | undefined {
    return this.idempotency[sha256Hex(key)];
  }

  /** 调用方已持有 withLock 时使用，避免嵌套等待导致死锁。 */
  async setIdempotencyUnlocked(key: string, record: IdempotencyRecord): Promise<void> {
    this.idempotency[sha256Hex(key)] = record;
    await atomicWrite(this.idempotencyFile, JSON.stringify(this.idempotency));
  }

  putIdempotency(key: string, record: IdempotencyRecord): Promise<void> {
    return this.withLock(() => this.setIdempotencyUnlocked(key, record));
  }

  withLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async save(next: StateFile): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await atomicWrite(this.stateFile, JSON.stringify(next, null, 2));
    this.state = next;
  }
}
