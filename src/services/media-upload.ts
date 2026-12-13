import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList } from 'node:net';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import type { MediaSecretConfig } from '../store/state';
import type { Runtime } from './runtime';

const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/u);
export const imgurClientIdSchema = z.string().trim().regex(/^[a-zA-Z0-9]{8,64}$/u, '请输入有效的 Imgur Client ID。');
export const IMGUR_IMAGE_HOST = 'i.imgur.com';
const imgurUploadEndpoint = new URL('https://api.imgur.com/3/upload');
export const uploadContractSchema = z.object({
  fileField: field,
  tokenField: field,
  responsePath: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_.-]{0,120}$/u),
}).refine(({ fileField, tokenField }) => fileField !== tokenField, '文件字段和 Token 字段必须不同。');

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(network, prefix, 'ipv4');

export class MediaUploadError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function uploadEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.port || !url.hostname.includes('.') ||
      !/[a-z]/iu.test(url.hostname)) throw new Error('图床接口须使用公网 HTTPS 域名与默认端口。');
  return url;
}

export function mediaUploadReady(config: Omit<MediaSecretConfig, 'token'> & { hasToken: boolean }) {
  return config.provider === 'easyimage' && config.hasToken && URL.canParse(config.endpoint) &&
    config.endpoint.startsWith('https://') && uploadContractSchema.safeParse(config).success;
}

export function imageType(input: Buffer) {
  if (input.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ['image/png', 'png'] as const;
  if (input.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return ['image/jpeg', 'jpg'] as const;
  if (/^GIF8[79]a$/u.test(input.toString('ascii', 0, 6))) return ['image/gif', 'gif'] as const;
  if (input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP') return ['image/webp', 'webp'] as const;
}

export function uploadedUrl(payload: unknown, responsePath: string, allowed: string[]) {
  const value = responsePath.split('.').reduce<unknown>((node, key) =>
    typeof node === 'object' && node !== null && Object.hasOwn(node, key) ? (node as Record<string, unknown>)[key] : undefined, payload);
  if (typeof value !== 'string' || !URL.canParse(value)) return;
  const url = new URL(value);
  const allowedHosts = allowed.map((host) => host.trim().toLowerCase()).filter(Boolean);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (allowedHosts.length > 0 && !allowedHosts.includes(url.hostname.toLowerCase()))) return;
  return url.href;
}

export async function boundedForm(request: Request, max: number) {
  const type = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data;/iu.test(type) || !request.body) throw new MediaUploadError(400, '请选择要上传的图片。');
  if (Number(request.headers.get('content-length')) > max) throw new MediaUploadError(413, '图片超过大小限制。');
  const chunks: Uint8Array[] = [];
  const reader = request.body.getReader();
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        throw new MediaUploadError(413, '图片超过大小限制。');
      }
      chunks.push(value);
    }
    try {
      return await new Response(new Uint8Array(Buffer.concat(chunks)), { headers: { 'Content-Type': type } }).formData();
    } catch {
      throw new MediaUploadError(400, '无法读取上传表单。');
    }
  } finally { reader.releaseLock(); }
}

async function publicAddress(url: URL) {
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some(({ address }) => blocked.check(address, 'ipv4'))) {
    throw new MediaUploadError(422, '图床域名不能指向私有或保留地址。');
  }
  return addresses[0]!.address;
}

function sendImage(url: URL, address: string, boundary: string, pieces: Buffer[], authorization?: string) {
  return new Promise<unknown>((resolve, reject) => {
    const remote = httpsRequest({
      hostname: address, servername: url.hostname, port: 443, path: url.pathname + url.search, method: 'POST',
      headers: {
        Host: url.hostname,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': pieces.reduce((sum, p) => sum + p.length, 0),
        ...(authorization && { Authorization: authorization }),
      },
      signal: AbortSignal.timeout(12_000),
    }, (response) => {
      if ((response.statusCode ?? 0) < 200 || (response.statusCode ?? 0) >= 300) {
        response.resume();
        reject(authorization && response.statusCode === 429
          ? new MediaUploadError(429, 'Imgur 上传额度暂时用完，请稍后再试。')
          : new MediaUploadError(502, '图床拒绝上传。'));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      response.on('data', (chunk: Buffer) => {
        length += chunk.length;
        if (length > 64_000) response.destroy(new Error('Response too large'));
        else chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { reject(new MediaUploadError(502, '无法解析图床响应。')); }
      });
    });
    remote.on('error', reject);
    for (const piece of pieces) remote.write(piece);
    remote.end();
  });
}

async function readUpload(request: Request, max: number) {
  const form = await boundedForm(request, max + 8192);
  const image = form.get('image');
  if (!(image instanceof File) || !image.size) throw new MediaUploadError(400, '请选择图片。');
  if (image.size > max) throw new MediaUploadError(413, '图片超过大小限制。');
  const bytes = Buffer.from(await image.arrayBuffer());
  const type = imageType(bytes);
  if (!type) throw new MediaUploadError(415, '只支持 PNG、JPEG、GIF 和 WebP。');
  return { bytes, type };
}

export async function uploadImage(request: Request, rt: Runtime): Promise<string> {
  const config = rt.state.getMediaConnection();
  if (!mediaUploadReady(rt.state.getMediaPublic())) throw new MediaUploadError(503, '请先在附件设置中配置图床和实际接口字段。');
  const contract = uploadContractSchema.parse(config);
  const endpoint = uploadEndpoint(config.endpoint);
  const { bytes, type } = await readUpload(request, rt.repo.site().media.maxFileSizeMB * 1024 * 1024);
  const address = await publicAddress(endpoint);
  const boundary = `melos-${randomBytes(16).toString('hex')}`;
  const prefix = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${contract.tokenField}"\r\n\r\n${config.token}\r\n--${boundary}\r\nContent-Disposition: form-data; name="${contract.fileField}"; filename="upload.${type[1]}"\r\nContent-Type: ${type[0]}\r\n\r\n`);
  const response = await sendImage(endpoint, address, boundary, [prefix, bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const url = uploadedUrl(response, contract.responsePath, rt.repo.site().mediaAllowedHosts);
  if (!url) throw new MediaUploadError(502, '图床响应没有提供可用的图片 URL。');
  return url;
}

export async function uploadImgurImage(request: Request, clientId: string, max: number): Promise<string> {
  const id = imgurClientIdSchema.parse(clientId);
  const input = await readUpload(request, max);
  let bytes: Buffer;
  let [mime, extension]: [string, string] = [...input.type];
  try {
    const limitInputPixels = 16_000_000;
    const raster = sharp(input.bytes, { animated: true, limitInputPixels });
    const { width = 0, height = 0, pages = 1, pageHeight } = await raster.metadata();
    if (!width || !height || width * (pageHeight ?? height) * pages > limitInputPixels) {
      throw new MediaUploadError(413, '图片像素或动画帧数超过限制。');
    }
    if (pages === 1) raster.autoOrient();
    if (mime === 'image/webp') {
      if (pages > 1) {
        raster.gif();
        [mime, extension] = ['image/gif', 'gif'];
      } else {
        raster.png();
        [mime, extension] = ['image/png', 'png'];
      }
    }
    bytes = await raster.toBuffer();
    if (bytes.length > max) throw new MediaUploadError(413, '转换后的图片超过大小限制。');
  } catch (error) {
    if (error instanceof MediaUploadError) throw error;
    throw new MediaUploadError(415, '无法读取这张图片，请选择有效的图片文件。');
  }
  const address = await publicAddress(imgurUploadEndpoint);
  const boundary = `melos-${randomBytes(16).toString('hex')}`;
  const prefix = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="upload.${extension}"\r\nContent-Type: ${mime}\r\n\r\n`);
  const response = await sendImage(imgurUploadEndpoint, address, boundary, [
    prefix, bytes, Buffer.from(`\r\n--${boundary}--\r\n`),
  ], `Client-ID ${id}`);
  const url = uploadedUrl(response, 'data.link', [IMGUR_IMAGE_HOST]);
  if (!url || !response || typeof response !== 'object' || !('success' in response) || response.success !== true || new URL(url).port) {
    throw new MediaUploadError(502, 'Imgur 响应没有提供可用的图片 URL。');
  }
  return url.replace(/^http:/u, 'https:');
}
