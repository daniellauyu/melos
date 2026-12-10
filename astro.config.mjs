// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// SSR 模式：内容修改后请求即时渲染，无需重新构建。
// 关闭 Astro 内置 checkOrigin：Astro 7 在未预配 allowedDomains 时会把所有 Host 回退为 localhost:<port>，
// 会误杀自托管多域名/IP/反代下的合法表单 POST；同源校验与 CSRF 防护由 src/middleware.ts 与表单 CSRF Token 统一实现。
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  server: { host: true },
  security: { checkOrigin: false },
  session: false,
  redirects: {
    '/joe-brand/astronaut-icon.svg': { destination: '/aria-brand/astronaut-icon.svg', status: 301 },
    '/joe-brand/astronaut-logo.svg': { destination: '/aria-brand/astronaut-logo.svg', status: 301 },
  },
});
