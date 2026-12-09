import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { auditCandidate, recordAdminAudit } from '../src/services/admin-audit';
import type { Runtime } from '../src/services/runtime';
import { formatOperationLog, Operations } from '../src/store/operations';
import { StateStore } from '../src/store/state';

const dirs: string[] = [];
async function stateDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'melos-audit-'));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('后台操作审计', () => {
  it('保留旧日志并归档超过在线上限的记录', async () => {
    const dir = await stateDir();
    const at = '2026-01-01T00:00:00.000Z';
    await writeFile(path.join(dir, 'journal.json'), JSON.stringify(Array.from({ length: 500 }, () => ({
      at, level: 'info', event: 'login', status: 303,
    }))));
    const operations = new Operations(dir);
    await operations.log('login-locked', 'warn', 429, { method: 'POST', route: '/admin/login' });
    expect((await operations.logs()).length).toBe(500);
    const reopened = new Operations(dir);
    const history = [];
    for await (const record of reopened.allLogs()) history.push(record);
    expect(history).toHaveLength(501);
    expect(history[0]).toMatchObject({ event: 'login', status: 303 });
    expect(history.at(-1)).toMatchObject({ event: 'login-locked', status: 429 });
  });

  it('分类登录结果与操作，只保存已知字段、路由模板及来源摘要', async () => {
    const dir = await stateDir();
    const state = new StateStore(dir);
    await state.load();
    await state.install('tester', 'Anonymous9/test-password');
    const operations = new Operations(dir);
    const runtime = { state, operations } as Runtime;
    const address = '203.0.113.11';
    for (const status of [401, 429, 303]) {
      await recordAdminAudit(runtime, { path: '/admin/login', pattern: '/admin/login', method: 'POST', status, address });
    }
    await recordAdminAudit(runtime, { path: '/admin/content', pattern: '/admin/content', method: 'POST', status: 303, address, actor: 'tester', operation: 'trash' });
    await recordAdminAudit(runtime, { path: '/admin/profile', pattern: '/admin/profile', method: 'POST', status: 400, address, actor: 'tester', operation: 'secret-form-value' });
    const records = await operations.logs();
    expect(records.map(({ event }) => event)).toEqual(['login-failed', 'login-locked', 'login-success', 'content-save', 'admin-change']);
    expect(records[2]?.actor).toBe('tester');
    expect(records[0]?.actor).toBeUndefined();
    expect(records[3]?.operation).toBe('trash');
    expect(formatOperationLog(records[3]!)).toContain('POST  /admin/content  trash');
    const text = await readFile(path.join(dir, 'journal.json'), 'utf8');
    expect(text).not.toContain(address);
    expect(text).not.toContain('secret-form-value');
    expect(text).not.toContain('test-password');
    expect(auditCandidate('/api/v1/moments', 'POST', false)).toBe(true);
    expect(auditCandidate('/api/v1/cli/session', 'PUT', false)).toBe(false);
    expect(auditCandidate('/admin/logs.txt', 'GET', false)).toBe(false);
    expect(auditCandidate('/admin/logs.txt', 'GET', true)).toBe(true);
  });
});
