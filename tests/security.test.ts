import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isCrossOriginFormPost, isHttpsRequest, requestOrigin } from '../src/utils/security';
import { renderMarkdown } from '../src/utils/markdown';
import { StateStore } from '../src/store/state';
import { blockedMediaHost, formatZodIssue, withIdempotency } from '../src/services/api';
import { z } from 'zod';
import type { Runtime } from '../src/services/runtime';

function makeReq(method: string, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost:3100/admin/setup', { method, headers });
}

describe('同源表单校验与反代 Origin 解析', () => {
  const fallbackUrl = new URL('http://localhost:3100/admin/setup');

  it('直连 127.0.0.1 时允许 Host 与 Origin 一致的表单 POST', () => {
    const req = makeReq('POST', {
      host: '127.0.0.1:3100',
      origin: 'http://127.0.0.1:3100',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(requestOrigin(req, fallbackUrl, false)).toBe('http://127.0.0.1:3100');
    expect(isCrossOriginFormPost(req, fallbackUrl, false)).toBe(false);
  });

  it('拦截 Origin 与 Host 不一致的跨站表单 POST', () => {
    const req = makeReq('POST', {
      host: '127.0.0.1:3100',
      origin: 'http://localhost:3100',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(isCrossOriginFormPost(req, fallbackUrl, false)).toBe(true);
  });

  it('拦截 Origin: null（沙箱 iframe 跨站提交）', () => {
    const req = makeReq('POST', {
      host: '127.0.0.1:3100',
      origin: 'null',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(isCrossOriginFormPost(req, fallbackUrl, false)).toBe(true);
  });

  it('遵循 Sec-Fetch-Site 放行同源并拦截跨站', () => {
    const same = makeReq('POST', {
      host: 'blog.example.com',
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/x-www-form-urlencoded',
    });
    const cross = makeReq('POST', {
      host: 'blog.example.com',
      'sec-fetch-site': 'cross-site',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(isCrossOriginFormPost(same, fallbackUrl, false)).toBe(false);
    expect(isCrossOriginFormPost(cross, fallbackUrl, false)).toBe(true);
  });

  it('TRUST_PROXY=true 时正确识别反代 HTTPS Origin 与 Secure 状态', () => {
    const req = makeReq('POST', {
      host: '127.0.0.1:3100',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'blog.example.com',
      origin: 'https://blog.example.com',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(requestOrigin(req, fallbackUrl, true)).toBe('https://blog.example.com');
    expect(isHttpsRequest(req, fallbackUrl, true)).toBe(true);
    expect(isCrossOriginFormPost(req, fallbackUrl, true)).toBe(false);
  });

  it('TRUST_PROXY=false 时忽略伪造的 X-Forwarded-* 头', () => {
    const req = makeReq('POST', {
      host: '127.0.0.1:3100',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'evil.example.com',
      origin: 'https://evil.example.com',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(requestOrigin(req, fallbackUrl, false)).toBe('http://127.0.0.1:3100');
    expect(isHttpsRequest(req, fallbackUrl, false)).toBe(false);
    expect(isCrossOriginFormPost(req, fallbackUrl, false)).toBe(true);
  });

  it('允许无 Origin 的命令行表单 POST、GET 与 JSON 请求', () => {
    expect(isCrossOriginFormPost(makeReq('GET', { origin: 'http://evil.com' }), fallbackUrl, false)).toBe(false);
    expect(
      isCrossOriginFormPost(
        makeReq('POST', { host: '127.0.0.1:3100', 'content-type': 'application/x-www-form-urlencoded' }),
        fallbackUrl,
        false,
      ),
    ).toBe(false);
    expect(
      isCrossOriginFormPost(
        makeReq('POST', { host: '127.0.0.1:3100', origin: 'http://evil.com', 'content-type': 'application/json' }),
        fallbackUrl,
        false,
      ),
    ).toBe(false);
  });
});

describe('Markdown 安全渲染', () => {
  it('转义原始 HTML 与 script 标签，防止 XSS', () => {
    const html = renderMarkdown('正常文字\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('API 幂等键', () => {
  it('同键重放返回一致结果、异内容返回 409 且不发生锁死锁', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'melos-idem-'));
    try {
      const state = new StateStore(dir);
      await state.load();
      const rt = { state } as unknown as Runtime;
      let calls = 0;

      const req1 = new Request('http://127.0.0.1:3000/api/v1/moments', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'unit-key-0001' },
      });
      const res1 = await withIdempotency(req1, rt, { content: 'hello' }, async () => {
        calls += 1;
        return { status: 201, body: { id: 'moment_1' } };
      });
      expect(res1.status).toBe(201);
      expect(calls).toBe(1);

      const res2 = await withIdempotency(req1, rt, { content: 'hello' }, async () => {
        calls += 1;
        return { status: 201, body: { id: 'moment_2' } };
      });
      expect(res2.status).toBe(201);
      expect(res2.headers.get('idempotent-replayed')).toBe('true');
      expect(await res2.json()).toEqual({ id: 'moment_1' });
      expect(calls).toBe(1);

      const res3 = await withIdempotency(req1, rt, { content: 'different' }, async () => ({
        status: 201,
        body: { id: 'moment_3' },
      }));
      expect(res3.status).toBe(409);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('blockedMediaHost 校验图片域名白名单且大小写不敏感', () => {
    expect(blockedMediaHost(['https://any.example.com/a.webp'], [])).toBeUndefined();
    expect(blockedMediaHost(['https://IMG.Example.com/a.webp', undefined], ['img.example.com'])).toBeUndefined();
    expect(blockedMediaHost(['https://img.example.com/a.webp', 'https://evil.test/b.png'], ['img.example.com'])).toBe('evil.test');
  });

  it('formatZodIssue 在空路径时不输出多余前导冒号', () => {
    const rootErr = z.string().min(3, '太短').safeParse('a');
    expect(rootErr.success).toBe(false);
    if (!rootErr.success) expect(formatZodIssue(rootErr.error)).toBe('太短');

    const fieldErr = z.object({ title: z.string().min(1, '必填') }).safeParse({ title: '' });
    expect(fieldErr.success).toBe(false);
    if (!fieldErr.success) expect(formatZodIssue(fieldErr.error)).toBe('title: 必填');
  });
});
