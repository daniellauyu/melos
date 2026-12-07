import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { hashPassword, verifyPassword } from '../utils/password';
import { hmacHex, randomToken, safeEqual, sha256Hex } from '../utils/security';
import { matchTotp, normalizeRecoveryCode, recoveryCodes, totpSecret } from '../utils/totp';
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
  twoFactor?: { secret: string; lastStep: number; recoveries: string[] };
  pendingTwoFactor?: { secret: string; expires: number };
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
  fileField?: string;
  tokenField?: string;
  responsePath?: string;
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

  hasTwoFactor(): boolean {
    return Boolean(this.state?.twoFactor);
  }

  pendingTwoFactor(now = Date.now()) {
    const pending = this.state?.pendingTwoFactor;
    return pending && pending.expires > now ? pending : undefined;
  }

  async authenticate(username: string, password: string, code: string, now = Date.now()): Promise<boolean> {
    return this.withLock(async () => {
      if (!this.verifyLogin(username, password)) return false;
      const current = this.state!;
      const verified = this.consumeFactor(current, code, now);
      if (!verified) return false;
      if (verified !== current) await this.save(verified);
      return true;
    });
  }

  private consumeFactor(current: StateFile, code: string, now: number): StateFile | undefined {
    const factor = current.twoFactor;
    if (!factor) return current;
    const step = matchTotp(factor.secret, code.trim(), factor.lastStep, now);
    if (step !== undefined) return { ...current, twoFactor: { ...factor, lastStep: step } };
    const normalized = normalizeRecoveryCode(code);
    if (!/^[A-F0-9]{20}$/u.test(normalized)) return;
    const hash = sha256Hex(normalized);
    const found = factor.recoveries.some((saved) => safeEqual(saved, hash));
    if (found) return { ...current, twoFactor: { ...factor, recoveries: factor.recoveries.filter((saved) => !safeEqual(saved, hash)) } };
  }

  async beginTwoFactor(password: string): Promise<void> {
    return this.withLock(async () => {
      const current = this.state;
      if (!current || current.twoFactor || !this.verifyLogin(current.username, password)) throw new Error('当前密码不正确，或两步验证已启用。');
      await this.save({ ...current, pendingTwoFactor: { secret: totpSecret(), expires: Date.now() + 10 * 60_000 } });
    });
  }

  async enableTwoFactor(password: string, code: string, now = Date.now()): Promise<string[]> {
    return this.withLock(async () => {
      const current = this.state;
      const pending = this.pendingTwoFactor(now);
      if (!current || current.twoFactor || !pending || !this.verifyLogin(current.username, password)) {
        throw new Error('设置已过期或当前密码不正确。');
      }
      const step = matchTotp(pending.secret, code.trim(), -1, now);
      if (step === undefined) throw new Error('验证码不正确。');
      const codes = recoveryCodes();
      await this.save({
        ...current, pendingTwoFactor: undefined, sessionSecret: randomToken(48),
        twoFactor: { secret: pending.secret, lastStep: step, recoveries: codes.map((value) => sha256Hex(normalizeRecoveryCode(value))) },
      });
      return codes;
    });
  }

  async disableTwoFactor(password: string, code: string): Promise<void> {
    return this.withLock(async () => {
      const current = this.state;
      if (!current?.twoFactor || !this.verifyLogin(current.username, password) || !this.consumeFactor(current, code, Date.now())) {
        throw new Error('当前密码或验证码不正确。');
      }
      await this.save({ ...current, twoFactor: undefined, pendingTwoFactor: undefined, sessionSecret: randomToken(48) });
    });
  }

  async changePassword(oldPassword: string, newPassword: string, code: string): Promise<void> {
    return this.withLock(async () => {
      const current = this.state;
      if (!current || !this.verifyLogin(current.username, oldPassword)) throw new Error('当前密码不正确。');
      const verified = this.consumeFactor(current, code, Date.now());
      if (!verified) throw new Error('验证码或恢复码不正确。');
      await this.save({ ...verified, passwordHash: hashPassword(newPassword), pendingTwoFactor: undefined, sessionSecret: randomToken(48) });
    });
  }

  /** 服务器本地恢复入口。 */
  async resetPassword(password: string, clearTwoFactor = false): Promise<void> {
    return this.withLock(async () => {
      if (!this.state) throw new Error('尚未安装');
      await this.save({
        ...this.state, passwordHash: hashPassword(password), sessionSecret: randomToken(48),
        pendingTwoFactor: undefined, ...(clearTwoFactor && { twoFactor: undefined }),
      });
    });
  }

  async rotateApiToken(): Promise<string> {
    return this.withLock(async () => {
      if (!this.state) throw new Error('尚未安装');
      const token = `${API_TOKEN_PREFIX}${randomToken(32)}`;
      await this.save({ ...this.state, apiTokenHash: sha256Hex(token) });
      return token;
    });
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

  getSmtpConnection(): SmtpSecretConfig {
    return { ...this.secrets.smtp };
  }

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
      await atomicWrite(this.secretsFile, JSON.stringify(this.secrets, null, 2), 0o600);
    });
  }

  getMediaConnection(): MediaSecretConfig {
    return { ...this.secrets.media };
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
          fileField: patch.fileField, tokenField: patch.tokenField, responsePath: patch.responsePath,
          token: nextToken,
        },
      };
      await mkdir(this.dir, { recursive: true });
      await atomicWrite(this.secretsFile, JSON.stringify(this.secrets, null, 2), 0o600);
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
    await atomicWrite(this.stateFile, JSON.stringify(next, null, 2), 0o600);
    this.state = next;
  }
}
