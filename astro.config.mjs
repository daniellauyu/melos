// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// SSR 模式：内容修改后请求即时渲染，无需重新构建。
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  server: { host: true },
  security: { checkOrigin: true },
});
