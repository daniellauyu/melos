/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    themePreview?: { layout: 'aria' | 'ink' | 'minimal'; packageId?: string; css?: string };
    skipAnalytics?: boolean;
    permalinkPath?: string;
    permalinkTerm?: string;
    auditAction?: 'device-authorization' | 'token-create' | 'token-revoke';
    auditOperation?: string;
    auditFormError?: boolean;
    hasAdminSession?: boolean;
    /** 已登录管理员（仅 /admin 路由由中间件写入） */
    admin?: { username: string; csrf: string };
  }
}

declare module '*.astro' {
  const component: (props: object) => unknown;
  export default component;
}
