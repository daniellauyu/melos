import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomToken, safeEqual } from '../src/utils/security';

export function openBrowser(url: string) {
  const [program, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  execFile(program, args, { timeout: 5000, windowsHide: true }, (error) => {
    if (error) process.stderr.write('浏览器未能自动打开，可以复制上方地址。\n');
  });
}

export async function listenForApproval() {
  const state = randomToken(24);
  let complete!: () => void;
  const approved = new Promise<void>((resolve) => { complete = resolve; });
  const server = createServer({ headersTimeout: 5000, requestTimeout: 5000 }, (req, res) => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const url = URL.parse(req.url ?? '/', origin);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' || req.headers.host !== origin.slice('http://'.length) || url?.origin !== origin || url.pathname !== '/callback' || !safeEqual(url.searchParams.get('state') ?? '', state)) {
      res.writeHead(400).end('授权回调无效。');
      return;
    }
    res.end('浏览器授权已批准。请返回终端查看登录结果。', complete);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    browser: { state, callback: `http://127.0.0.1:${port}/callback` },
    approved,
    close: () => { server.close(); server.closeAllConnections(); },
  };
}
