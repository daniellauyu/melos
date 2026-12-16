import { EventEmitter } from 'node:events';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import { expect, it, vi } from 'vitest';
import { uploadImage, uploadImgurImage } from '../src/services/media-upload';
import { commentUploadBarVisible } from '../src/services/comment-editor';
import type { Runtime } from '../src/services/runtime';
import sharp from 'sharp';

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => [{ address: '8.8.8.8', family: 4 }]),
}));
vi.mock('node:https', () => ({ request: vi.fn() }));

function mockUpload(payload: object, statusCode = 200) {
  const chunks: Buffer[] = [];
  const simulateRequest = (_options: RequestOptions, onResponse: (response: IncomingMessage) => void) => {
    const response = Object.assign(new EventEmitter(), { statusCode, resume() {} });
    const outgoing = Object.assign(new EventEmitter(), {
      write: (part: Buffer) => chunks.push(part),
      end: () => {
        onResponse(response as unknown as IncomingMessage);
        response.emit('data', Buffer.from(JSON.stringify(payload)));
        response.emit('end');
      },
    });
    return outgoing as unknown as ClientRequest;
  };
  vi.mocked(request).mockImplementation(simulateRequest as unknown as typeof request);
  return chunks;
}

it('将 EasyImage multipart 图片和 token 发往已解析地址，仅返回顶层 url', async () => {
  const chunks = mockUpload({
    url: 'https://images.example.org/uploaded.png',
    del: 'https://images.example.org/delete?id=private',
  });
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

it('评论上传使用独立的 Imgur Client ID，转换 WebP 并只接收 Imgur 直链', async () => {
  const chunks = mockUpload({ data: { link: 'https://i.imgur.com/fixture.png', deletehash: 'ignored' }, success: true });
  const valid = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#f00' } }).webp().toBuffer();
  const makeRequest = (bytes = new Uint8Array(valid)) => {
    const raster = new FormData();
    raster.set('image', new File([bytes], 'fixture.webp', { type: 'image/webp' }));
    return new Request('http://localhost/comments/editor', { method: 'POST', body: raster });
  };
  await expect(uploadImgurImage(makeRequest(), 'FixtureClientId', 1024 * 1024)).resolves.toBe('https://i.imgur.com/fixture.png');
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    servername: 'api.imgur.com', path: '/3/upload', method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Client-ID FixtureClientId' }),
  }), expect.any(Function));
  const multipart = Buffer.concat(chunks).toString('latin1');
  expect(multipart).toContain('name="image"; filename="upload.png"');
  expect(multipart).not.toContain('FixtureClientId');
  await expect(uploadImgurImage(makeRequest(Uint8Array.of(1, 2, 3)), 'FixtureClientId', 1024 * 1024))
    .rejects.toMatchObject({ status: 415 });
  mockUpload({ data: { link: 'https://other.example.org/wrong.png' }, success: true });
  await expect(uploadImgurImage(makeRequest(), 'FixtureClientId', 1024 * 1024)).rejects.toMatchObject({ status: 502 });
  mockUpload({}, 429);
  await expect(uploadImgurImage(makeRequest(), 'FixtureClientId', 1024 * 1024)).rejects.toMatchObject({ status: 429 });
});

it('后台未开启评论传图或未就绪时，对访客隐藏前台评论上传栏', () => {
  expect(commentUploadBarVisible({ uploadEnabled: false, allowImageUpload: false, isOwnerSession: false })).toBe(false);
  expect(commentUploadBarVisible({ uploadEnabled: false, allowImageUpload: false, isOwnerSession: true })).toBe(false);
  expect(commentUploadBarVisible({ uploadEnabled: false, allowImageUpload: true, isOwnerSession: false })).toBe(false);
  expect(commentUploadBarVisible({ uploadEnabled: false, allowImageUpload: true, isOwnerSession: true })).toBe(true);
  expect(commentUploadBarVisible({ uploadEnabled: true, allowImageUpload: true, isOwnerSession: false })).toBe(true);
});
