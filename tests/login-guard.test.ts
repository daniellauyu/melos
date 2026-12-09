import { describe, expect, it, vi } from 'vitest';
import { LoginGuard } from '../src/services/login-guard';

describe('后台登录限制', () => {
  it('第 5 次失败立即锁定，锁定时跳过校验，冷却后继续输错会升级', async () => {
    let now = 0;
    const guard = new LoginGuard(() => now);
    const incorrect = vi.fn(async () => false);
    const correct = vi.fn(async () => true);
    for (const remaining of [4, 3, 2, 1]) {
      expect(await guard.verify('source', incorrect)).toEqual({ status: 'invalid', remaining });
    }
    expect(await guard.verify('source', incorrect)).toEqual({ status: 'locked', retryAfter: 60 });
    expect(await guard.verify('source', correct)).toEqual({ status: 'locked', retryAfter: 60 });
    expect(correct).not.toHaveBeenCalled();
    now += 60_000;
    expect(await guard.verify('source', incorrect)).toEqual({ status: 'locked', retryAfter: 300 });
    now += 300_000;
    expect(await guard.verify('source', incorrect)).toEqual({ status: 'locked', retryAfter: 900 });
    now += 900_000;
    expect(await guard.verify('source', incorrect)).toEqual({ status: 'locked', retryAfter: 3600 });
    now += 3600_000;
    expect(await guard.verify('source', correct)).toEqual({ status: 'ok' });
    expect(await guard.verify('source', incorrect)).toEqual({ status: 'invalid', remaining: 4 });
  });

  it('站点总次数保护覆盖多个 IP，冷却和成功登录可恢复尝试', async () => {
    let now = 0;
    const guard = new LoginGuard(() => now);
    for (let attempt = 0; attempt < 19; attempt++) {
      expect(await guard.verify(`source-${attempt}`, async () => false)).toEqual({ status: 'invalid', remaining: 4 });
    }
    expect(await guard.verify('last', async () => false)).toEqual({ status: 'locked', retryAfter: 300 });
    const correct = vi.fn(async () => true);
    expect(await guard.verify('different', correct)).toEqual({ status: 'locked', retryAfter: 300 });
    expect(correct).not.toHaveBeenCalled();
    now += 300_000;
    expect(await guard.verify('different', correct)).toEqual({ status: 'ok' });
    expect(await guard.verify('new', async () => false)).toEqual({ status: 'invalid', remaining: 4 });
  });

  it('并发请求共享锁定状态，过期历史不升级下一次失败', async () => {
    let now = 0;
    const guard = new LoginGuard(() => now);
    const check = vi.fn(async () => false);
    const results = await Promise.all(Array.from({ length: 12 }, () => guard.verify('source', check)));
    expect(check).toHaveBeenCalledTimes(5);
    expect(results.slice(4).every((result) => result.status === 'locked')).toBe(true);
    now += 24 * 3600_000;
    expect(await guard.verify('source', check)).toEqual({ status: 'invalid', remaining: 4 });
  });
});
