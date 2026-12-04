/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /** 已登录管理员（仅 /admin 路由由中间件写入） */
    admin?: { username: string; csrf: string };
  }
}
