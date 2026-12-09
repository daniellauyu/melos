import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authenticate } from '../src/services/api';
import { CliAuthorization } from '../src/services/cli-authorization';
import type { Runtime } from '../src/services/runtime';
import { CLI_TOKEN_LIFETIME, StateStore } from '../src/store/state';
import { randomToken, sha256Hex, WindowLimiter } from '../src/utils/security';

const directories: string[] = [];

async function stateStore() {
  const dir = await mkdtemp(path.join(tmpdir(), 'melos-cli-test-'));
  directories.push(dir);
  const state = new StateStore(dir);
  await state.load();
  const master = await state.install('melos', 'temporary-test-password');
  return { dir, state, master };
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('CLI 浏览器授权', () => {
  it('仅存凭证哈希，限制文章权限，重启保留授权，撤销独立设备', async () => {
    const { dir, state, master } = await stateStore();
    const device = new CliAuthorization();
    const token = `mlc_${randomToken()}`;
    const { userCode } = device.start(sha256Hex(token), '测试设备')!;
    expect(device.pendingFor(token)).toBe(true);
    expect(state.cliCredential(token)).toBeUndefined();
    expect(await device.approve(userCode, state)).toBe(true);
    expect(await device.approve(userCode, state)).toBe(false);
    expect(device.pendingFor(token)).toBe(false);
    expect(await readFile(path.join(dir, 'state.json'), 'utf8')).not.toContain(token);

    const restarted = new StateStore(dir);
    await restarted.load();
    const rt = {
      state: restarted, trustProxy: false, apiLimiter: new WindowLimiter(60, 60_000), apiAuthLimiter: new WindowLimiter(30, 60_000),
    } as Runtime;
    const request = (credential: string) => new Request('https://blog.example/api/v1/posts', { headers: { Authorization: `Bearer ${credential}` } });
    expect(authenticate(request(token), rt, undefined, 'posts').ok).toBe(true);
    expect(authenticate(request(token), rt).ok).toBe(false);
    expect(authenticate(request(master), rt).ok).toBe(true);

    await restarted.revokeCli(restarted.cliCredentials()[0]!.id);
    expect(authenticate(request(token), rt, undefined, 'posts').ok).toBe(false);
    expect(authenticate(request(master), rt).ok).toBe(true);
  });

  it('等待凭证原子写入期间继续报告 pending，并禁止重复批准', async () => {
    const { state } = await stateStore();
    const device = new CliAuthorization();
    const token = `mlc_${randomToken()}`;
    const { userCode } = device.start(sha256Hex(token), 'Agent')!;
    let finish!: (value: boolean) => void;
    vi.spyOn(state, 'authorizeCli').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const approval = device.approve(userCode, state);
    expect(device.pendingFor(token)).toBe(true);
    expect(await device.approve(userCode, state)).toBe(false);
    finish(true);
    expect(await approval).toBe(true);
    expect(device.pendingFor(token)).toBe(false);
  });

  it('短码与设备凭证独立过期', async () => {
    const { state } = await stateStore();
    let now = 1_000;
    const device = new CliAuthorization(() => now);
    const token = `mlc_${randomToken()}`;
    const pending = device.start(sha256Hex(token), 'Agent')!;
    now += pending.expiresIn * 1_000;
    expect(await device.approve(pending.userCode, state)).toBe(false);
    expect(device.pendingFor(token)).toBe(false);
    const next = device.start(sha256Hex(token), 'Agent')!;
    expect(await device.approve(next.userCode.toLowerCase(), state)).toBe(true);
    expect(state.cliCredential(token, now)?.expiresAt).toBe(now + CLI_TOKEN_LIFETIME);
    expect(state.cliCredential(token, now + CLI_TOKEN_LIFETIME)).toBeUndefined();
  });

  it('浏览器请求绑定回调，设备码不能批准浏览器请求', async () => {
    const { state } = await stateStore();
    const device = new CliAuthorization();
    const token = `mlc_${randomToken()}`;
    const callbackState = randomToken(24);
    const start = device.start(sha256Hex(token), '测试设备', 'publish', {
      callback: 'http://127.0.0.1:45678/callback', state: callbackState,
    })!;
    expect(device.browserRequest(start.browserKey!)).toEqual({ label: '测试设备', scope: 'publish' });
    expect(await device.approve(start.userCode, state)).toBe(false);
    expect(await device.approveBrowser(start.browserKey!, state)).toBe(`http://127.0.0.1:45678/callback?state=${callbackState}`);
    expect(state.cliCredential(token)?.scope).toBe('publish');
    expect(await device.approveBrowser(start.browserKey!, state)).toBeUndefined();
  });

  it('按个人 Token 权限限制读写与管理，并能单独撤销', async () => {
    const { dir, state } = await stateStore();
    const rt = { state, trustProxy: false, apiLimiter: new WindowLimiter(60, 60_000), apiAuthLimiter: new WindowLimiter(30, 60_000) } as Runtime;
    const tokens = await Promise.all((['read', 'publish', 'manage'] as const).map((scope) => state.createPersonalToken(scope, scope, 7)));
    const expected = [[true, false, false, true, false], [true, true, false, true, true], [true, true, true, true, true]];
    const permissions = ['read', 'publish', 'manage', 'posts-read', 'posts'] as const;
    for (const [index, token] of tokens.entries()) {
      const request = new Request('https://blog.example/api/v1/posts', { headers: { Authorization: `Bearer ${token}` } });
      expect(permissions.map((permission) => authenticate(request, rt, undefined, permission).ok)).toEqual(expected[index]);
      expect(state.cliCredential(token!)?.source).toBe('token');
      expect(await readFile(path.join(dir, 'state.json'), 'utf8')).not.toContain(token!);
    }
    await state.revokeCli(state.cliCredential(tokens[0]!)!.id);
    expect(state.cliCredential(tokens[0]!)).toBeUndefined();
    expect(state.cliCredential(tokens[1]!)).toBeDefined();
  });
});
