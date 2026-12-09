import { randomBytes } from 'node:crypto';
import type { CliScope } from '../schema/cli';
import type { StateStore } from '../store/state';
import { randomToken, sha256Hex, WindowLimiter } from '../utils/security';

const expiresIn = 600;
const interval = 3;
const maxPending = 256;
const codePattern = /^[0-9A-F]{8}$/u;
export const cliTokenPattern = /^mlc_[A-Za-z0-9_-]{43}$/u;

interface BrowserRequest { callback: string; state: string }
interface Pending {
  tokenHash: string;
  label: string;
  expiresAt: number;
  scope?: CliScope;
  browser?: BrowserRequest & { key: string };
  approving?: boolean;
}

export class CliAuthorization {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly now = Date.now) {}

  start(tokenHash: string, label: string, scope?: CliScope, browser?: BrowserRequest) {
    const now = this.now();
    for (const [code, entry] of this.pending) {
      if (entry.expiresAt <= now && !entry.approving) this.pending.delete(code);
    }
    if (this.pending.size >= maxPending || [...this.pending.values()].some((entry) => entry.tokenHash === tokenHash)) return;
    let code: string;
    do {
      code = randomBytes(4).toString('hex').toUpperCase();
    } while (this.pending.has(code));
    const entry = { tokenHash, label, scope, expiresAt: now + expiresIn * 1000,
      ...(browser && { browser: { ...browser, key: randomToken(24) } }) };
    this.pending.set(code, entry);
    return {
      userCode: `${code.slice(0, 4)}-${code.slice(4)}`, expiresIn, interval,
      verificationPath: '/admin/cli',
      ...(entry.browser && { browserKey: entry.browser.key }),
    };
  }

  browserRequest(key: string) {
    const found = this.findBrowser(key);
    return found && { label: found[1].label, scope: found[1].scope };
  }

  private findBrowser(key: string) {
    return [...this.pending].find(([, entry]) => entry.browser?.key === key && entry.expiresAt > this.now());
  }

  async approveBrowser(key: string, state: StateStore): Promise<string | undefined> {
    const found = this.findBrowser(key);
    if (!found || !found[1].browser || !await this.commit(found[0], found[1], state)) return;
    const callback = new URL(found[1].browser.callback);
    callback.searchParams.set('state', found[1].browser.state);
    return callback.href;
  }

  async approve(rawCode: string, state: StateStore, requestedScope?: CliScope): Promise<boolean> {
    const code = rawCode.trim().toUpperCase().replace('-', '');
    if (!codePattern.test(code)) return false;
    const entry = this.pending.get(code);
    if (!entry || entry.browser || (entry.scope ?? 'publish') !== (requestedScope ?? 'publish')) return false;
    return this.commit(code, entry, state);
  }

  private async commit(code: string, entry: Pending, state: StateStore): Promise<boolean> {
    if (entry.approving || entry.expiresAt <= this.now()) return false;
    entry.approving = true;
    try {
      const approved = await state.authorizeCli(entry.tokenHash, entry.label, this.now(), entry.scope);
      if (this.pending.get(code) === entry) this.pending.delete(code);
      return approved;
    } finally {
      entry.approving = false;
    }
  }

  pendingFor(token: string): boolean {
    const hash = sha256Hex(token);
    return [...this.pending.values()].some((entry) =>
      (entry.approving || entry.expiresAt > this.now()) && entry.tokenHash === hash);
  }
}

export const cliAuthorization = new CliAuthorization();
export const cliStartLimiter = new WindowLimiter(10, 60_000);
export const cliPollLimiter = new WindowLimiter(100, 60_000);
export const cliApprovalLimiter = new WindowLimiter(15, 60_000);
