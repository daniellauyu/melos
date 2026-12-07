import { EventEmitter } from 'node:events';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import { expect, it, vi } from 'vitest';
import { uploadImage } from '../src/services/media-upload';
import type { Runtime } from '../src/services/runtime';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '8.8.8.8', family: 4 }]),
}));
vi.mock('node:https', () => ({ request: vi.fn() }));

it('将 EasyImage multipart 图片和 token 发往已解析地址，仅返回顶层 url', async () => {
  const chunks: Buffer[] = [];
  const simulateRequest = (_options: RequestOptions, onResponse: (response: IncomingMessage) => void) => {
    const response = Object.assign(new EventEmitter(), { statusCode: 200 });
    const outgoing = Object.assign(new EventEmitter(), {
      write: (part: Buffer) => chunks.push(part),
      end: () => {
        onResponse(response as unknown as IncomingMessage);
        response.emit('data', Buffer.from(JSON.stringify({
          url: 'https://images.example.org/uploaded.png',
          del: 'https://images.example.org/delete?id=private',
        })));
        response.emit('end');
      },
    });
    return outgoing as unknown as ClientRequest;
  };
  vi.mocked(request).mockImplementation(simulateRequest as unknown as typeof request);
  const config = {
    provider: 'easyimage', endpoint: 'https://images.example.org/api/index.php', token: 'fixture-only-token',
    fileField: 'image', tokenField: 'token', responsePath: 'url',
  };
  const rt = {
    state: { getMediaConnection: () => config, getMediaPublic: () => ({ ...config, hasToken: true }) },
    repo: { site: () => ({ media: { maxFileSizeMB: 1 }, mediaAllowedHosts: ['images.example.org'] }) },
  } as unknown as Runtime;
  const multipart = new FormData();
  multipart.set('image', new File([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1)], 'fixture.png', { type: 'image/png' }));

  expect(await uploadImage(new Request('http://localhost/admin/media-upload', { method: 'POST', body: multipart }), rt))
    .toBe('https://images.example.org/uploaded.png');
  expect(lookup).toHaveBeenCalledWith('images.example.org', { all: true, family: 4 });
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    hostname: '8.8.8.8', servername: 'images.example.org', path: '/api/index.php', method: 'POST',
    headers: expect.objectContaining({ 'Content-Type': expect.stringMatching(/^multipart\/form-data; boundary=/u) }),
  }), expect.any(Function));
  expect(Buffer.concat(chunks).toString('latin1')).toContain('name="token"\r\n\r\nfixture-only-token');
  expect(Buffer.concat(chunks).toString('latin1')).toContain('name="image"; filename="upload.png"');
});
