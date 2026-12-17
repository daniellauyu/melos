<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./public/melos-brand/offbeat-night.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./public/melos-brand/offbeat-day.svg" />
    <img alt="Melos" src="./public/melos-brand/offbeat-day.svg" width="220" />
  </picture>
</p>

<p align="center">
  <strong>生活如诗，文字如歌。</strong><br />
  AI 原生（AI-Native）、Markdown 原生、无数据库、单服务自托管开源博客与个人内容发布系统
</p>

<p align="center">
  🇨🇳 <strong>简体中文</strong> · <a href="./README.en.md">🇺🇸 English</a>
</p>

<p align="center">
  <a href="./docs/QUICKSTART.md">3 分钟极速部署</a> ·
  <a href="./docs/DEPLOYMENT.md">完整运维手册</a> ·
  <a href="https://github.com/daniellauyu/melos-theme-aria">Aria 旗舰主题</a> ·
  <a href="./docs/CLI.md">CLI &amp; MCP 指南</a> ·
  <a href="./docs/API.md">开放 API</a>
</p>

**Melos** 基于 **Astro（SSR 模式，Node adapter）+ TypeScript** 构建。与传统博客不同，Melos 从底层为 **人机协同写作与 AI 自主运营** 设计：不仅提供极简的写作台与多主题前台，还内置**零第三方依赖的全站自动埋点、多维运营报表、离线 IP 归属地、脱敏访问日志、开放 REST API、独立 CLI 与原生 MCP（Model Context Protocol）服务**。你的 AI Agent（Codex、Claude、Cursor 等）可以直接读取站点流量、内容、评论与爬虫数据，在授权范围内通过 `--dry-run` 预演并执行变更，再用同一数据口径对比变更前后的运营效果。

当前源码版本为 Melos `v0.1.44`。完整版本变更记录见 [更新日志](./CHANGELOG.md)。详细文档见 [3 分钟极速部署](./docs/QUICKSTART.md)、[完整运维手册](./docs/DEPLOYMENT.md)、[产品设计](./docs/PRODUCT.md)、[后台使用](./docs/ADMIN-REQUIREMENTS.md)、[架构](./docs/ARCHITECTURE.md)、[主题契约](./docs/THEME-REQUIREMENTS.md)、[HTTP API](./docs/API.md) 及 [CLI 与 MCP 指南](./docs/CLI.md)。

---

## 界面预览

| Aria 旗舰主题博客首页 | Melos 管理后台工作台 |
| :---: | :---: |
| ![Aria 旗舰主题博客首页](./docs/images/quickstart/08-blog-home.png) | ![Melos 管理后台工作台](./docs/images/quickstart/03-admin-dashboard.png) |

| 主题库一键切换 Aria | 后台版本管理与 Aria 3 秒免重启热更新 |
| :---: | :---: |
| ![主题库一键切换 Aria](./docs/images/quickstart/05-theme-library.png) | ![后台版本管理与 Aria 3 秒免重启热更新](./docs/images/quickstart/07-aria-hot-updated.png) |

---

## 核心特色：AI 原生内容运营闭环

1. **读数据（全站自动采集，零第三方依赖）**
   - **全站自动埋点与会话有效停留**：内置零 PII 前端埋点，支持 15 秒有效停留心跳（5 分钟无操作停表、30 分钟会话、遵循 GPC、`sendBeacon` 补尾跳）、首页与文章卡片曝光/点击/完读、代码复制、目录跳转、外链点击、动态与公告互动、点赞以及实时在线人数；后台提供「数据统计（概览/登录/内容三 Tab + 7×24 热力矩阵 + 地区/来路/设备三栏分布）」「埋点明细（含页面停留弹窗与 IP 反查）」与「操作日志」三个独立管理视图，均支持筛选芯片与安全 CSV 导出。
   - **内置离线 IP 归属地与地区屏蔽**：零第三方依赖手写 `ip2region_v4.xdb` 纯内存查询，无需外网 API 或 CDN 地理头即可开箱解析国内省市/运营商与海外国家，全面驱动评论按地区屏蔽、地区先审后发、评论属地展示、会话埋点与后台访问日志地区解析（同时兼容可信反代头与 `GeoLite2-City.mmdb`）。
   - **结构化 HTTP 访问日志**：支持 `MELOS_LOG_LEVEL` 与 `MELOS_LOG_FORMAT`（`text`/`json`），按状态码自动分级、高频探活/心跳成功降 `debug`，严格剥离 `?query` 与敏感头。
   - **多维运营报表与区间对比**：按站点时区、页面路径、来源域名、设备/爬虫与事件类型聚合统计，支持等长不重叠时间窗口的前后对比（`analytics compare`），方便量化评估标题、摘要、SEO 或排版改动的效果。
   - **RSS、Sitemap 与搜索爬虫监测**：记录 RSS 源站请求总量与趋势、Sitemap 请求及可识别搜索引擎爬虫来访记录。
   - **站点访问日志与访问策略**。在「数据统计 → 站点访问日志」展开单条请求，查看 IP、地区、User-Agent、浏览器发送的 Referer、语言和 UTM 推广参数。明细保存在 `STATE_DIR/access-logs/`，默认保留 14 天，可设 1–90 天，每个 UTC 日保留最新 5,000 条。管理 API、CLI、MCP、NDJSON 导出和远程同步提供脱敏结果。
     公网地区可由可信反代提供，也可将 GeoLite2 City 数据库放到 `STATE_DIR/geoip/GeoLite2-City.mmdb` 后重启，从本地文件查询。内网 IP 显示「本地 / 内网」。
     访问策略可为公开页、登录和 API 分别设置关闭、观察、限流或拦截，并配置 IP 白名单。
   - **历史访问量增量导入**：支持通过 CLI 预演并增量合并旧站累计访问、单篇阅读量与分日统计，防重复计入与重叠冲突。

2. **控全站（开放 API + 独立 CLI + 原生 MCP）**
   - 提供完整的 `/api/v1` REST API、零运行时依赖的单文件 `melos` CLI，以及开箱即用的 `melos mcp`（stdio）服务，一键生成 Codex / Cursor / Claude 配置。
   - 具备**分级权限（`read` / `publish` / `manage`）**、**变更预演（`--dry-run`）**、**幂等防重（`Idempotency-Key`）** 与 **乐观锁防覆盖（`ETag` / `If-Match`）**，让 AI Agent 安全操作生产站点。

   | 管理域 | 通过 CLI / MCP / API 可执行的操作 |
   | --- | --- |
   | **文章（Posts）** | 查询、读取全文与 ETag、创建草稿、发布/定时发布、撤回、删除、仅用 YAML/结构化参数局部更新摘要/封面/分类/标签/单篇 SEO 与元数据 |
   | **动态（Moments）** | 查询、读取、图文动态创建、编辑内容/图片/标签、发布、撤回、带确认删除 |
   | **独立页面（Pages）** | 查询、读取、创建、局部更新、发布、删除 |
   | **评论（Comments）** | 按目标/状态/关键词查询、回复、审核通过/拒绝、批量审核与清理 |
   | **友链与公告** | 友链管理；公告草稿保存、发布、撤回与删除（与主题后台共用正文） |
   | **分类与标签** | 读取全站分类与标签目录，支持后台多级分类树排序与联动重命名 |
   | **站点设置与 SEO** | 读取/局部更新站点标题、默认 SEO 描述与关键词、全站收录开关（`allowIndexing`）、旧链接兼容开关与自定义 301 重定向规则（`permalinks`） |
   | **数据、日志与备份** | 查询周期统计汇总、多维运营报表、等长区间对比、脱敏站点访问日志、导入历史访问量，以及一键远程拉取全站数据到本地备份（`melos sync pull`） |

---

## 其他核心能力

- **纯 Markdown 唯一真源，无数据库**：文章、动态、页面、评论与 `site.yml` 全部以 UTF-8 Markdown + YAML 保存在 `CONTENT_DIR`；安装状态、凭证哈希与运行态统计隔离保存在 `STATE_DIR`。内存索引 + 原子写入，发布与切换主题秒级生效。
- **单服务极简自托管**：博客前台、极简 `/admin` 写作台与 `/api/v1` 运行在同一个轻量 Node.js 进程中，无构建队列，支持本地一键启动、Docker Compose 或宝塔 Node 项目部署。
- **安全边界清晰**：首次安装从 `/admin/setup` 开始，生成一次性展示的随机后台路径与 `API_TOKEN`，安装后固定 `/admin` 返回 404；支持 TOTP 两步验证、登录渐进锁定、CSRF、XSS 清洗、路径穿越与符号链接防护。
- **12 模块可插拔隔离**：`posts`、`moments`、`pages`、`archives`、`taxonomy`、`search`、`rss`、`seo`、`comments`、`analytics`、`links`、`photos` 均可独立开关；关闭后路由返回 404、导航与脚本移除、本地文件完整保留。
- **多主题热切换与独立源码主题**：内置 `ink`（默认）和 `minimal` 两套主题，支持一键热切换、声明式 JSON 主题包，以及独立源码主题（如旗舰杂志风主题 [Aria](https://github.com/daniellauyu/melos-theme-aria)）。
- **备份迁移、离线快照与独立更新**：支持内容与状态成对备份恢复、一键生成可脱离 Node 运行的离线静态 HTML 快照，以及从 GitHub Releases 独立升级 Melos 核心或 Aria 主题并在健康检查失败时自动回滚。

---

## 快速开始

本地开发需要 Node.js `>= 22.23.4` 和 npm。

```bash
git clone https://github.com/daniellauyu/melos.git
cd melos
npm ci
npm run dev
```

开发服务默认监听 `4321`：
- 博客首页：`http://localhost:4321/`
- 首次安装向导：`http://localhost:4321/admin/setup`
- 健康检查：`http://localhost:4321/healthz`

> 空目录首次安装会自动创建一篇可编辑/可删除的 `Hello World` 示例文章，默认关闭搜索引擎收录。如需体验内置完整示例，请先复制 `examples/content` 到新目录并通过 `CONTENT_DIR` 指定，避免污染仓库示例文件。

### 安装独立 Aria 主题

将 [melos-theme-aria](https://github.com/daniellauyu/melos-theme-aria) 放在 Melos 同级目录，执行：

```bash
npm run theme:install -- ../melos-theme-aria
npm run check
npm run build
npm start
```

卸载主题：`npm run theme:remove -- aria` 后重新构建（自动回退到内置 `ink` 主题并保留原配置）。详见 [主题契约](./docs/THEME-REQUIREMENTS.md)。

---

## CLI 与 AI Agent（MCP）快速上手

在运行中站点的「系统管理 → 命令行与 MCP」下载安装独立 CLI 后，即可直接使用 `melos` 命令（本地源码开发也可运行 `npm run build:cli` 生成可执行文件 `dist/cli/melos.mjs`）：

```bash
# 浏览器/设备码登录（支持多站点 profile）
melos login https://blog.example.com --admin-url "$MELOS_ADMIN_URL"

# 文章、动态与局部 SEO 管理
melos post create ./article.md --json
melos post update POST_ID --settings-file settings.yml --dry-run
melos moment create "今天记录一点生活。" --publish --json

# 评论审核与数据运营查询
melos comment list --status pending --json
melos analytics summary --range 30 --json
melos analytics report --group-by path --json
melos analytics compare --path /archives/hello.html --from 2026-12-08 --to 2026-12-14 --baseline-from 2026-12-01 --baseline-to 2026-12-07 --json
melos analytics logs --kind crawler --limit 50 --json

# 一键从远程生产站同步全量数据到本地目录或归档（含文章、评论、完整 site.yml 配置、品牌图与访问量统计，自动排除生产凭证）
melos sync pull --to ./data/backup-prod --yes
melos sync pull --archive ./backups/prod-backup.json.gz

# 生成 MCP 配置接入 Codex / Cursor / Claude
melos mcp config codex
melos mcp config cursor
melos mcp config claude
```

完整命令、权限模型、历史访问量导入与 MCP 工具清单见 [CLI 与 MCP 指南](./docs/CLI.md)。

---

## 开放 API 与 iOS 快捷指令

首次安装完成页会一次性展示 `API_TOKEN`（可在后台轮换），所有 `/api/v1/*` 接口均支持 Bearer Token 鉴权、限流、统一错误结构 `{ code, message, requestId }`、`Idempotency-Key` 幂等创建与 `If-Match` / `ETag` 乐观锁更新：

```bash
curl -X POST https://blog.example.com/api/v1/moments \
  -H "Authorization: Bearer <API_TOKEN>" \
  -H "Idempotency-Key: demo-moment-0001" \
  -H "Content-Type: application/json" \
  -d '{"content":"今天记录一点生活。","images":["https://img.example.com/photo.webp"],"tags":["生活"],"draft":false}'
```

iPhone 用户可直接导入内置的 [发文字动态](./public/shortcuts/melos-text.shortcut) 或 [发图文动态](./public/shortcuts/melos-photo.shortcut) 快捷指令（运行中站点也可从 `/shortcuts/` 下载）。完整端点说明见 [HTTP API 文档](./docs/API.md)。

---

## 3 分钟快速部署（Docker）

只需一个 `docker-compose.yml`（已内置 Aria 旗舰主题，免装 Node、免编译），详见 [3 分钟极速部署指南](./docs/QUICKSTART.md)：

```yaml
services:
  melos:
    image: ghcr.io/daniellauyu/melos:latest
    container_name: melos
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      TRUST_PROXY: "true"
    volumes:
      - ./content:/app/content
      - ./state:/app/state
```

```bash
# 1. 启动 Melos
docker compose up -d

# 2. 浏览器访问 http://你的服务器IP:3000/admin/setup 完成初始化（30 秒）

# 3. 以后更新 Melos 核心只需：
docker compose pull && docker compose up -d
```

- **Aria 主题独立热更新**：登录后台「系统管理 → 版本与更新（`/admin/updates`）」，一键从公开仓库 `daniellauyu/melos-theme-aria` 热更新样式与前端资源，**3 秒生效且无需重启容器**（支持一键回滚）。
- **进阶运维**：宝塔面板 HTTPS 反代、升级期 503 自动刷新页（[`deploy/503.html`](./deploy/503.html) + [`deploy/nginx-baota-fallback.conf`](./deploy/nginx-baota-fallback.conf)）、宿主机脚本一键升级（`sh /opt/melos/upgrade-from-github.sh`）、全量备份迁移与 Node.js 部署，详见 [完整生产运维手册](./docs/DEPLOYMENT.md)。

### 环境变量

| 变量 | 用途 | 默认值 |
| --- | --- | --- |
| `HOST` | Node 生产服务监听地址 | `0.0.0.0` |
| `PORT` | Node 生产服务端口 | `3000` |
| `CONTENT_DIR` | 内容目录（Markdown、评论、品牌资源、`site.yml`） | `./content` |
| `STATE_DIR` | 状态目录（凭证哈希、统计、访问日志，须独立于 `CONTENT_DIR`） | `./state` |
| `TRUST_PROXY` | 是否信任反代转发头（`X-Forwarded-*`） | `false` |
| `MELOS_PORT` | Compose 宿主机映射端口 | `3000` |

---

## 常用脚本

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动本地开发服务 |
| `npm run check` | 运行 `astro check` 与 `tsc --noEmit` 类型检查 |
| `npm test` | 运行 Vitest 自动化测试 |
| `npm run build` | 构建 Astro SSR 服务与独立 CLI 到 `dist/` |
| `npm run test:integration` | 生产服务集成测试与离线静态快照验收 |
| `npm start` | 运行生产服务（`node dist/server/entry.mjs`） |
| `npm run admin:entry` | 读取现有 `STATE_DIR` 对应的随机后台入口 |
| `npm run admin:reset-password` | 本地重置管理员密码（可选 `-- --reset-two-factor`） |
| `npm run export -- ./melos.json.gz` | 导出内容、配置、评论与品牌资源归档 |
| `npm run import -- ./melos.json.gz ./restored-content` | 校验并恢复内容归档到新目录 |
| `npm run export-static -- http://127.0.0.1:4321 ./static-output` | 生成可独立托管的静态 HTML 快照 |

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。欢迎自由使用、修改与二次分发，请保留原始版权与许可声明，并欢迎在站点页脚保留 Melos 署名。
