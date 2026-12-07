# Melos

> 生活如诗，文字如歌。

Melos 是基于 **Astro（SSR 模式，Node adapter）+ TypeScript** 的极简、Markdown 原生、无数据库、单服务自托管个人内容发布系统。

当前处于 M0 阶段。系统设计、部署边界和代码结构见 [整体架构设计](./docs/ARCHITECTURE.md)，产品目标与后续规划见 [产品与技术设计文档](./docs/PRODUCT.md)。

## 特性（M0 最小可运行版）

- **单服务自托管**：前台、极简 `/admin`、手机发布 `/api/v1` 运行在同一个 Node 进程中。
- **纯 Markdown 存储，无数据库**：内容与站点配置全部以 UTF-8 Markdown + YAML 保存在 `content/`；安装状态与凭证哈希保存在 `state/`（`STATE_DIR`），两者严格分离。
- **WordPress 式首次安装**：首次访问 `/admin` 自动进入 `/admin/setup`，完成站点标题与强密码管理员设置，并生成一次性展示的 `API_TOKEN`。
- **多主题热切换**：内置 `ink`、`minimal` 两套自研主题，在 `/admin/settings` 一键切换刷新即生效。
- **模块可开关**：可在后台开关 `posts`、`moments`、`pages`，关闭后对应路由返回 404 且导航自动移除，磁盘源文件保留。
- **手机发布 API**：支持文章和动态的增删改查，使用 Bearer Token 鉴权。创建可用 `Idempotency-Key` 防止重复提交，更新可用 `ETag` / `If-Match` 检测并发修改。

## 快速开始

本地开发需要 Node.js `>= 22.23.4` 和 npm。

```bash
git clone https://github.com/daniellauyu/melos-blog.git
cd melos-blog
npm ci
npm run dev
```

开发服务默认监听 4321。首次打开后台时，按向导设置站点标题、管理员账号和密码，并选择是否允许搜索引擎索引。安装完成后可在后台管理文章、动态和独立页面。

- [博客首页](http://localhost:4321/)
- [管理后台](http://localhost:4321/admin)
- [健康检查](http://localhost:4321/healthz)

## 部署

### Node.js

从仓库根目录执行以下命令。宝塔 Node 项目的启动命令可填写 `npm start`，工作目录设为项目根目录。

```bash
npm ci
npm run build
HOST=127.0.0.1 PORT=3000 npm start
```

启动后访问 `http://localhost:3000/admin` 完成首次安装。

### Docker Compose

```bash
docker compose up -d --build
docker compose ps
```

默认访问 `http://localhost:3000/`。可用 `MELOS_PORT=8080 docker compose up -d` 修改宿主机端口。Compose 会把项目根目录下的 `content/` 和 `state/` 挂载到容器。升级时先备份这两个目录，再更新代码并重新构建镜像。

### Nginx 反向代理

配置 HTTPS，将请求转发到 Node 服务监听的地址，并在 Node 或 Compose 的运行环境中设置 `TRUST_PROXY=true`。启用后应限制上游服务端口仅供可信代理访问。将站点公开 URL 设置为实际域名。

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

让 Node 服务提供全部站点路由，避免通过 Nginx 直接公开项目目录。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 启动本地开发服务 |
| `npm run check` | 运行 `astro check` 与 `tsc --noEmit` 类型检查 |
| `npm test` | 运行 Vitest 自动化测试 |
| `npm run build` | 构建 Astro SSR 生产产物到 `dist/` |
| `npm run preview` | 本地预览构建产物 |
| `npm start` | 运行生产服务（`node dist/server/entry.mjs`） |
| `npm run admin:reset-password` | 忘记密码时在服务器本地重置管理员密码并使旧会话失效 |

## 环境变量（`.env.example`）

在启动进程、进程管理器或 Compose 中设置以下变量。管理员密码哈希、会话密钥和 API Token 哈希由应用保存在 `STATE_DIR`。

| 变量 | 用途 |
|---|---|
| `HOST` | Node 生产服务监听地址 |
| `PORT` | Node 生产服务端口，项目部署示例使用 `3000` |
| `CONTENT_DIR` | 内容目录，默认 `./content` |
| `STATE_DIR` | 安装状态目录，默认 `./state`，应位于内容目录之外 |
| `TRUST_PROXY` | 是否信任反向代理提供的转发头，默认 `false` |
| `MELOS_PORT` | Compose 专用的宿主机映射端口，默认 `3000` |

## 手机发布 API 示例

首次安装后保存系统显示一次的 `API_TOKEN`。可在 `/admin/settings` 轮换，旧 Token 会立即失效。以下示例发布一条动态。

```bash
curl -X POST http://127.0.0.1:3000/api/v1/moments \
  -H "Authorization: Bearer <API_TOKEN>" \
  -H "Idempotency-Key: demo-moment-0001" \
  -H "Content-Type: application/json" \
  -d '{"content":"今天记录一点生活。","images":["https://img.example.com/photo.webp"],"tags":["生活"],"draft":false}'
```

| 请求 | 方法 |
|---|---|
| `/api/v1/posts`、`/api/v1/moments` | `GET` 列表，`POST` 创建 |
| `/api/v1/posts/{id}`、`/api/v1/moments/{id}` | `GET` 详情，`PATCH` 更新，`DELETE` 删除 |

重试创建请求时复用原来的幂等键。同一个键如果用于不同内容，服务会返回 `409`。更新时可将详情响应的 `ETag` 放入 `If-Match`，版本冲突返回 `412`。错误响应包含 `code`、`message` 和 `requestId`。

## 备份与恢复

- `content/` 包含文章、动态、页面和 `site.yml`。部署中的实际内容建议单独备份。
- 完整迁移时，在停服后一起备份实际的 `CONTENT_DIR` 和 `STATE_DIR`。状态备份含敏感数据，应限制访问并独立于 Git 保存。
- 只恢复 `content/` 时，新实例需重新完成安装向导并更新客户端的 API Token。

## 目录概览

```text
content/     # 唯一内容真源（site.yml、posts/、moments/、pages/）
state/       # 运行状态与凭证哈希（不进入 Git，不进入内容导出）
src/         # Astro 页面、中间件、模块、主题、存储与服务层
scripts/     # 运维脚本（如管理员密码重置）
tests/       # 自动化测试
docs/        # 产品与架构设计文档
```

## 开源状态

项目目前处于私有开发阶段，开源许可证将在公开发布前确定。
