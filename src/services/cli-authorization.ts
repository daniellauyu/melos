import { randomBytes } from 'node:crypto';
import type { StateStore } from '../store/state';
import { sha256Hex, WindowLimiter } from '../utils/security';

const expiresIn = 600;
const interval = 3;
const maxPending = 256;
const codePattern = /^[0-9A-F]{8}$/u;
export const cliTokenPattern = /^mlc_[A-Za-z0-9_-]{43}$/u;

interface Pending {
  tokenHash: string;
  label: string;
  expiresAt: number;
  approving?: boolean;
}

export class CliAuthorization {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly now = Date.now) {}

  start(tokenHash: string, label: string) {
    const now = this.now();
    for (const [code, entry] of this.pending) {
      if (entry.expiresAt <= now) this.pending.delete(code);
    }
    if (this.pending.size >= maxPending || [...this.pending.values()].some((entry) => entry.tokenHash === tokenHash)) return;
    let code: string;
    do {
      code = randomBytes(4).toString('hex').toUpperCase();
    } while (this.pending.has(code));
    this.pending.set(code, { tokenHash, label, expiresAt: now + expiresIn * 1000 });
    return { userCode: `${code.slice(0, 4)}-${code.slice(4)}`, expiresIn, interval, verificationPath: '/admin/cli' };
  }

  async approve(rawCode: string, state: StateStore): Promise<boolean> {
    const code = rawCode.trim().toUpperCase().replace('-', '');
    if (!codePattern.test(code)) return false;
    const entry = this.pending.get(code);
    if (!entry || entry.approving || entry.expiresAt <= this.now()) return false;
    entry.approving = true;
    try {
      const approved = await state.authorizeCli(entry.tokenHash, entry.label, this.now());
      if (this.pending.get(code) === entry) this.pending.delete(code);
      return approved;
    } finally {
      entry.approving = false;
    }
  }

  pendingFor(token: string): boolean {
    const hash = sha256Hex(token);
    return [...this.pending.values()].some((entry) => entry.expiresAt > this.now() && entry.tokenHash === hash);
  }
}

export const cliAuthorization = new CliAuthorization();
export const cliStartLimiter = new WindowLimiter(10, 60_000);
export const cliPollLimiter = new WindowLimiter(100, 60_000);
export const cliApprovalLimiter = new WindowLimiter(15, 60_000);
