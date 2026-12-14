import { randomBytes } from 'node:crypto';
import { adminEntryPattern } from '../utils/admin-path';
import type { CliScope } from '../schema/cli';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { hashPassword, verifyPassword } from '../utils/password';
import { hmacHex, randomToken, safeEqual, sha256Hex } from '../utils/security';
import { matchTotp, normalizeRecoveryCode, recoveryCodes, totpSecret } from '../utils/totp';
import { assertNotSymlink, atomicWrite } from './fs';

/**
 * 安装状态与凭证（位于 STATE_DIR，不进入 content/、Git 或导出包）。
 * 只保存哈希与密钥，不保存明文管理员密码或 API Token。
 */
interface StateFile {
  version: 1;
  installedAt: string;
  username: string;
  adminBase?: string;
  passwordHash: string;
  sessionSecret: string;
  apiTokenHash: string;
  cliCredentials?: CliCredential[];
  twoFactor?: { secret: string; lastStep: number; recoveries: string[] };
  pendingTwoFactor?: { secret: string; expires: number };
}

interface CliCredential {
  id: string;
  label: string;
  tokenHash: string;
  scope?: CliScope;
  source?: 'device' | 'token';
  createdAt?: number;
  expiresAt: number;
}

export const CLI_TOKEN_LIFETIME = 30 * 24 * 60 * 60_000;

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
  imgurClientId: string;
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
  imgurClientId: '',
};

export interface IdempotencyRecord {
  requestHash: string;
  status: number;
  body: string;
  createdAt?: string;
}

const API_TOKEN_PREFIX = 'mlt_';
const createAdminBase = () => `/admin-${randomBytes(18).toString('hex')}`;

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
    await assertNotSymlink(this.dir);
    await assertNotSymlink(this.stateFile);
    await assertNotSymlink(this.idempotencyFile);
    await assertNotSymlink(this.secretsFile);
    try {
      this.state = JSON.parse(await readFile(this.stateFile, 'utf8')) as StateFile;
      if (this.state && !adminEntryPattern.test(this.state.adminBase ?? '')) {
        await this.save({ ...this.state, adminBase: createAdminBase() });
      }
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
        imgurClientId: typeof parsed.imgurClientId === 'string' ? parsed.imgurClientId : '',
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      this.secrets = structuredClone(DEFAULT_SECRETS);
    }
  }

  isInstalled(): boolean {
    return this.state !== null;
  }

  adminBase(): string | undefined {
    return this.state?.adminBase;
  }

  username(): string | null {
    return this.state?.username ?? null;
  }

  /** 完成安装：保存用户名、密码哈希、会话密钥与 API Token 哈希。返回一次性明文 Token。 */
  async install(username: string, password: string, prepareSite?: () => Promise<unknown>): Promise<string> {
    return this.withLock(async () => {
      if (this.state) throw new Error('已安装');
      const token = `${API_TOKEN_PREFIX}${randomToken(32)}`;
      const next: StateFile = {
        version: 1,
        installedAt: new Date().toISOString(),
        username,
        adminBase: createAdminBase(),
        passwordHash: hashPassword(password),
        sessionSecret: randomToken(48),
        apiTokenHash: sha256Hex(token),
      };
      await prepareSite?.();
      await this.save(next);
      return token;
    });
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

  cliCredentials(now = Date.now()) {
    return (this.state?.cliCredentials ?? [])
      .filter((credential) => credential.expiresAt > now)
      .map(({ id, label, expiresAt, scope, source, createdAt }) => ({ id, label, expiresAt, scope, source, createdAt }));
  }

  async authorizeCli(tokenHash: string, label: string, now = Date.now(), scope?: CliScope, source: 'device' | 'token' = 'device', lifetime = CLI_TOKEN_LIFETIME): Promise<boolean> {
    return this.withLock(async () => {
      const current = this.state;
      if (!current) return false;
      const credentials = (current.cliCredentials ?? []).filter((credential) => credential.expiresAt > now);
      if (credentials.length >= 100 || credentials.some((credential) => safeEqual(credential.tokenHash, tokenHash))) return false;
      await this.save({
        ...current,
        cliCredentials: [...credentials, { id: randomToken(12), label, tokenHash, scope, source, createdAt: now, expiresAt: now + lifetime }],
      });
      return true;
    });
  }

  async createPersonalToken(label: string, scope: CliScope, days: 7 | 30 | 90): Promise<string | undefined> {
    const token = `mlc_${randomToken(32)}`;
    return await this.authorizeCli(sha256Hex(token), label, Date.now(), scope, 'token', days * 24 * 60 * 60_000) ? token : undefined;
  }

  cliCredential(token: string, now = Date.now()) {
    if (!/^mlc_[A-Za-z0-9_-]{43}$/u.test(token)) return undefined;
    const hash = sha256Hex(token);
    const credential = this.state?.cliCredentials?.find(({ expiresAt, tokenHash }) => expiresAt > now && safeEqual(tokenHash, hash));
    return credential && { id: credential.id, label: credential.label, expiresAt: credential.expiresAt, scope: credential.scope, source: credential.source };
  }

  async revokeCli(id: string): Promise<void> {
    await this.withLock(async () => {
      const current = this.state;
      if (!current?.cliCredentials?.some((credential) => credential.id === id)) return;
      await this.save({ ...current, cliCredentials: current.cliCredentials.filter((credential) => credential.id !== id) });
    });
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

  getImgurClientId(): string {
    return this.secrets.imgurClientId;
  }

  async saveImgurClientId(clientId: string): Promise<void> {
    return this.withLock(async () => {
      await mkdir(this.dir, { recursive: true });
      const next = { ...this.secrets, imgurClientId: clientId };
      await atomicWrite(this.secretsFile, JSON.stringify(next, null, 2), 0o600);
      this.secrets = next;
    });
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

  // ---------- 幂等记录（24 小时 TTL + 最多 500 条 + 0o600 权限） ----------

  private pruneIdempotency(now = Date.now()): void {
    const cutoff = now - 24 * 60 * 60_000;
    const entries = Object.entries(this.idempotency).filter(([, rec]) => {
      if (!rec.createdAt) return true;
      const ts = Date.parse(rec.createdAt);
      return Number.isFinite(ts) && ts >= cutoff;
    });
    if (entries.length > 500) {
      entries.sort((a, b) => Date.parse(a[1].createdAt ?? '') - Date.parse(b[1].createdAt ?? ''));
      entries.splice(0, entries.length - 500);
    }
    this.idempotency = Object.fromEntries(entries);
  }

  getIdempotency(key: string): IdempotencyRecord | undefined {
    const rec = this.idempotency[sha256Hex(key)];
    if (!rec) return undefined;
    if (rec.createdAt) {
      const ts = Date.parse(rec.createdAt);
      if (!Number.isFinite(ts) || Date.now() - ts > 24 * 60 * 60_000) return undefined;
    }
    return rec;
  }

  /** 调用方已持有 withLock 时使用，避免嵌套等待导致死锁。 */
  async setIdempotencyUnlocked(key: string, record: IdempotencyRecord): Promise<void> {
    this.pruneIdempotency();
    this.idempotency[sha256Hex(key)] = {
      ...record,
      createdAt: record.createdAt ?? new Date().toISOString(),
    };
    await mkdir(this.dir, { recursive: true });
    await atomicWrite(this.idempotencyFile, JSON.stringify(this.idempotency), 0o600);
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
