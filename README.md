# Melos

> 生活如诗，文字如歌。

Melos 是基于 **Astro（SSR 模式，Node adapter）+ TypeScript** 的极简、Markdown 原生、无数据库、单服务自托管个人内容发布系统。

当前功能对应 Melos v0.1.23。详细说明见 [产品设计](./docs/PRODUCT.md)、[后台使用](./docs/ADMIN-REQUIREMENTS.md)、[架构](./docs/ARCHITECTURE.md)、[主题](./docs/THEME-REQUIREMENTS.md)、[API](./docs/API.md) 和 [CLI](./docs/CLI.md)。

## 主要功能

- **单服务自托管**：前台、随机入口的管理后台、手机发布 `/api/v1` 运行在同一个 Node 进程中。
- **纯 Markdown 存储，无数据库**：内容与站点配置全部以 UTF-8 Markdown + YAML 保存在 `content/`；安装状态与凭证哈希保存在 `state/`（`STATE_DIR`），两者严格分离。
- **首次安装**从 `/admin/setup` 开始。填写站点标题、管理员用户名与强密码，保存在完成页展示一次的随机后台入口和 `API_TOKEN`。安装后固定 `/admin` 返回 404。
- **多主题热切换**：内置 Ink（新站默认）和 Minimal，可选安装独立的 Aria，在「外观」中切换或安装 Melos 主题包。主题设置按主题保存。
- **模块可开关**：可在后台开关文章、动态、页面以及归档、分类标签、搜索、订阅、友链、相册、评论和统计。模块关闭后收起相应入口，保留本地内容。
- **本地评论与留言板**：支持先审后发、爱心喜欢、高赞排序和访客自助撤回或删除。博主可在后台或 CLI 查询、回复和审核评论。
- **手机发布 API**：支持文章和动态的增删改查，使用 Bearer Token 鉴权。创建可用 `Idempotency-Key` 防止重复提交，更新可用 `ETag` / `If-Match` 检测并发修改。

## 快速开始

本地开发需要 Node.js `>= 22.23.4` 和 npm。

```bash
git clone https://github.com/daniellauyu/melos.git
cd melos
npm ci
npm run dev
```

开发服务默认监听 4321。首次打开后台时，按向导设置站点标题、管理员账号和密码，并选择是否允许搜索引擎索引。安装完成后可在后台管理文章、动态和独立页面。

- [博客首页](http://localhost:4321/)
- [首次安装](http://localhost:4321/admin/setup)
- [健康检查](http://localhost:4321/healthz)

新站在空内容目录中自动生成最小配置，默认关闭搜索引擎收录。若想导入示例，请在首次启动前将 examples/content 复制到一个新的空目录，并把 CONTENT_DIR 指向它。已有站点应同时设置 CONTENT_DIR 和 STATE_DIR。两者支持在项目 .env 中配置，进程环境变量优先。

### 安装独立 Aria 主题

把可信的 melos-theme-aria 源码放在 Melos 仓库旁边，在 Melos 根目录运行以下命令。也可以在 theme:install 后传入其他目录。

```sh
npm run theme:install -- ../melos-theme-aria
npm run check
npm run build
npm start
```

开发时可在安装后直接运行 npm run dev。生产部署在构建镜像或服务前完成同步。通用安装命令支持其他可信本地主题目录，卸载使用 `npm run theme:remove -- <主题 ID>` 后重新构建。无参数安装与卸载沿用 Aria 工作流。缺少当前源码主题时展示 Ink，保留原主题设置。请在独立主题仓库修改源码，安装位置的手工修改会阻止同步。[源码清单和版本兼容](docs/THEME-REQUIREMENTS.md#11-完整主题接入)

Aria 前台右上角的写作快捷入口仅在博主登录后显示。也可以直接打开安装时保存的后台入口。旧版升级后，在服务器以同一 `STATE_DIR` 运行 `npm run admin:entry` 读取入口路径。

点 Aria 顶栏的骰子可随机打开一篇已发布的文章。

### 发布文章

在后台「博客文章 → 写文章」输入标题和正文。点「存草稿」可随时保存。点「发布」先打开设置弹窗，核对标题、别名、摘要、分类和标签，也可设置封面及 SEO。高级页签提供发表时间、置顶和评论等选项。在弹窗点「确认发布」后才公开，未来日期会进入定时发布。

已发布文章可通过「文章设置」更新配置或撤回为草稿。文章参数储存在 Markdown Frontmatter。批量分析后可用 `melos post update POST_ID --settings-file settings.yml` 单独调整摘要、SEO 或其他文章参数。[后台文章设置](./docs/ADMIN-REQUIREMENTS.md#3-文章动态与页面) · [CLI 设置示例](./docs/CLI.md#只更新文章设置)

## 后台操作

- 「外观」管理主题库、主题设置、主菜单和主题文件。安装包示例见 [Melos 主题包](./public/melos-theme-example.json)。
- 「文章」列表展示独立分类、标签、评论数与本地访问量，支持批量转草稿、移入回收站及导入草稿。每篇文章在编辑器确认发布。
- 「分类目录」管理多级分类（名称、别名、上级目录、封面图、描述）与排序，支持从已有文章一键同步分类，以及重命名分类时同步更新已有文章。
- 「博客设置 → 文章设置」可设置首页每页显示的文章条数（3–40）和翻页方式。默认的「查看更多」在当前页追加文章，也可切换为「数字分页」。排序在翻页时保留。
- 「博客设置」配置图床。EasyImage 使用 `multipart/form-data`，图片字段为 `image`，凭证字段为 `token`，读取顶层 `url`。配置完成后，写作台可直接插入上传后的图片地址。
- 「个人资料」管理公开资料、密码和 TOTP 两步验证。「开发者选项」查看脱敏日志、资源和本地访问统计。
- 右上角「界面偏好」可设置后台配色、主题色、桌面导航、内容区宽度和页头滚动行为。改动即时生效，保存在当前浏览器。

- 「博客设置 → 常规设置」可分别上传 Logo 和 Favicon 的日间、夜间版本，或填写图片链接。前台随外观模式切换，每种图片只设置一张时两种模式共用。支持静态 SVG、PNG、JPEG、GIF、WebP、AVIF，Favicon 另支持 ICO。每张 Logo ≤ 512 KB、2048 × 1024，每张 Favicon ≤ 256 KB、512 × 512 且为正方形。上传文件保存于 `CONTENT_DIR/branding/`，随内容备份和静态导出移动。

### 评论与留言审核

在「博客设置 → 评论设置」启用评论和留言板。勾选「新评论审核后公开」后，所有新访客评论和留言都进入「评论管理 → 待审核」。如只希望审核部分地区，可设置「指定地区评论先审后发」。需要完全禁止评论的地区使用单独的屏蔽规则。

审核前，作者可在发表评论的原浏览器看到「当前评论仅自己可见」并撤回。公开后，作者可以删除自己的评论。删除已公开的主评论时，已有公开回复会保留，原评论显示「该评论已删除」。旧评论、换浏览器或清除 Cookie 后的评论可由博主在后台处理。

## 部署

[宝塔手动部署教程](docs/DEPLOYMENT.md)涵盖配套源码、Compose 或 Node 服务、HTTPS 反代、首次安装和已有站点迁移。生产站点请使用独立的内容目录与状态目录。

### Node.js

从仓库根目录执行以下命令。宝塔 Node 项目的启动命令可填写 `npm start`，工作目录设为项目根目录。

```bash
npm ci
npm run build
HOST=127.0.0.1 PORT=3000 npm start
```

启动后访问 `http://localhost:3000/admin/setup` 完成首次安装。

### Docker Compose

可用 `./scripts/install.sh docker` 一次构建、启动并等待健康检查。已有 Node 环境可运行 `./scripts/install.sh node`。

```bash
docker compose up -d --build --wait
docker compose ps
```

默认访问 `http://localhost:3000/`。与本机 Nginx 配合时，使用 `MELOS_PUBLISH=127.0.0.1:3000 docker compose up -d` 将应用端口绑定到回环地址。Compose 读取宿主机的 CONTENT_DIR 和 STATE_DIR，默认挂载项目下的 `content/` 和 `state/`。升级时先备份这两个目录，再更新代码并重新构建镜像。

源码主题需要在构建前安装。可以用 `MELOS_IMAGE` 指定候选镜像标签，先执行 `docker compose build melos`，演练后再运行 `docker compose up -d --no-build --wait melos`。保留旧镜像标签以便回滚。使用同一个 Compose 项目和数据挂载切换镜像。

并行对比时使用不同的 Compose 项目名、`MELOS_CONTAINER_NAME`、`MELOS_PUBLISH` 和数据目录。用 `MELOS_PUBLISH=127.0.0.1:3001` 可将新实例仅绑定本机。

### Nginx 反向代理

配置 HTTPS，将请求转发到 Node 服务监听的地址，并在 Node 或 Compose 的运行环境中设置 `TRUST_PROXY=true`。启用后应限制上游服务端口仅供可信代理访问。将站点公开 URL 设置为实际域名。

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_cache off;
}
```

让 Node 服务提供全部站点路由。源代码、数据和备份存放在站点静态根目录之外。整站反代关闭页面缓存以保留登录、评论可见性和新发布内容的正确行为。

## 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 启动本地开发服务 |
| `npm run check` | 运行 `astro check` 与 `tsc --noEmit` 类型检查 |
| `npm test` | 运行 Vitest 自动化测试 |
| `npm run test:integration` | 先运行 `npm run build`。使用临时数据与随机回环端口，验证安装、后台切换、模块开关、发布状态和离线快照。安装或移除 Aria 后需重新构建 |
| `npm run build` | 构建 Astro SSR 服务和独立 CLI 到 `dist/` |
| `npm run preview` | 本地预览构建产物 |
| `npm start` | 运行生产服务（`node dist/server/entry.mjs`） |
| `npm run admin:entry` | 使用生产实例的 `STATE_DIR` 读取当前随机后台路径 |
| `npm run admin:reset-password` | 在服务器本地重置密码并使旧会话失效。必要时用 `-- --reset-two-factor` 一并重置两步验证 |
| `npm run export -- ./melos.json.gz` | 导出站点配置、Markdown 和评论 |
| `npm run import -- ./melos.json.gz ./restored-content` | 校验备份并恢复到新目录或空目录 |
| `npm run export-static -- http://127.0.0.1:4321 ./static-output` | 从同一内容目录运行的本机服务生成公开页面快照 |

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

## 终端发布与 Agent 接入

```bash
npm run build:cli
node dist/cli/melos.mjs login https://blog.example.com
node dist/cli/melos.mjs post create ./article.md --json
node dist/cli/melos.mjs post publish POST_ID --json
```

也可以从已部署站点的「系统管理 → 命令行与 MCP」下载独立 CLI。设备授权、多站点、ETag 和 Agent 接入见 [Melos CLI 使用指南](./docs/CLI.md)。

## 手机发布 API 示例

在 iPhone 上导入 [发文字动态](./public/shortcuts/melos-text.shortcut) 或 [发图文动态](./public/shortcuts/melos-photo.shortcut)。运行时输入手机可访问的 Melos HTTPS 根地址和 API Token。发图文前需在后台配置 EasyImage 2.0。模板通过 Apple 签名，可从运行中的站点路径 `/shortcuts/` 下载。


首次安装后保存系统显示一次的 `API_TOKEN`。可在后台「博客设置」轮换，旧 Token 会立即失效。以下示例发布一条动态。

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

运行 `npm run migration:report -- ./content ./restored-content http://127.0.0.1:3000` 输出 JSON 校验报告。报告对比文件内容和历史地址，检查站内链接并列出引用的外部图床图片。第三个参数为已启动的恢复实例，可选。提供时同时检查公开页面的 HTTP 200 和历史地址的 301。外部图片列入人工联调清单。校验 Hexo、Jekyll 或 Obsidian 的原始 Markdown 时，运行 `npm run migration:report -- --markdown ./原稿 ./content`，按文件查看公开状态、正文差异、附件和历史地址。


- `content/` 包含文章、动态、页面、评论和 `site.yml`。可在「开发者选项」下载内容备份，或用上述命令导出。静态快照保留公开页面和分页、本地品牌图片与主题资源。远程图片保持原链接，公开评论以首屏只读内容呈现。
- 完整迁移时，在停服后一起备份实际的 `CONTENT_DIR` 和 `STATE_DIR`。状态备份含敏感数据，应限制访问并独立于 Git 保存。
- 只恢复 `content/` 时，新实例需重新完成安装向导、更新客户端的 API Token，并重新安装站点引用的自定义主题包。

## 目录概览

```text
content/     # 唯一内容真源（site.yml、posts/、moments/、pages/、comments/）
state/       # 运行状态与凭证哈希（不进入 Git，不进入内容导出）
src/         # Astro 页面、中间件、模块、主题、存储与服务层
scripts/     # 运维脚本（如管理员密码重置）
tests/       # 自动化测试
docs/        # 产品与架构设计文档
```

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。欢迎自由使用、修改与二次分发，请保留原始版权与许可声明，并欢迎在站点页脚保留 Melos 署名。
