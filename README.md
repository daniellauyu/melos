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
  <a href="./CHANGELOG.md"><img alt="版本 v0.1.46" src="./docs/images/badges/version-zh.svg" /></a>
  <img alt="Node.js >= 22.23.4" src="./docs/images/badges/node.svg" />
  <a href="./docs/ARCHITECTURE.md"><img alt="架构 Astro SSR · 无数据库" src="./docs/images/badges/stack-zh.svg" /></a>
  <a href="./docs/CLI.md"><img alt="AI 原生 CLI · MCP · API" src="./docs/images/badges/ai-zh.svg" /></a>
  <a href="https://github.com/daniellauyu/melos-theme-aria"><img alt="旗舰主题 Aria · 咏叹" src="./docs/images/badges/theme-zh.svg" /></a>
  <a href="./LICENSE"><img alt="MIT License" src="./docs/images/badges/license.svg" /></a>
</p>

<p align="center">
  🇨🇳 <strong>简体中文</strong> · <a href="./README.en.md">🇺🇸 English</a>
</p>

<p align="center">
  <a href="#项目介绍">项目介绍</a> ·
  <a href="#能力矩阵">能力矩阵</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#界面预览">界面预览</a> ·
  <a href="#配置与常用脚本">配置与常用脚本</a> ·
  <a href="#参与贡献与开源协议">开源协议</a>
</p>

## 项目介绍

在「主题设置 → 侧边栏与博主 → 评论友链标识」选择文字徽章（默认）、头像右下角标、昵称后链接图标或头像绿色描边。侧栏和评论区共用设置，头像角标用金色表示首页友链、绿色表示内页友链。需同步更新核心并重新构建主题模板。

**Melos** 基于 **Astro（SSR 模式，Node adapter）+ TypeScript** 构建。与传统博客不同，Melos 从底层为 **人机协同写作与 AI 自主运营** 设计：所有内容以纯 UTF-8 Markdown + YAML 保存，无需数据库；同时内置**零第三方依赖的全站自动埋点、多维运营报表、离线 IP 归属地、SEO 主动推送与安全策略、开放 REST API、独立 CLI 与原生 MCP（Model Context Protocol）服务**。你的 AI Agent（Codex、Claude、Cursor、OpenCode 等）可以直接读取站点数据，在分级授权下通过 `--dry-run` 预演并执行变更，再用同一数据口径复盘效果。

**典型使用场景**

- **个人写作与数字花园**：Markdown 唯一真源，零构建队列、秒级发布，支持文章、图文动态、独立页、相册、友链、离线图表与数学公式。
- **AI Agent 闭环运营**：通过原生 `melos mcp` 与 `melos` CLI 接入主流 Agent，自动化完成内容发布、单篇 SEO 优化、评论审核、百度/IndexNow 推送、流量复盘与恶意 IP 封禁。
- **极简自托管与长期归档**：单 Node.js 进程 / 单 Docker 容器运行，支持成对备份恢复、`melos sync pull` 远程同步以及可脱离 Node 托管的离线静态 HTML 快照。

**项目结构**

| 目录 | 用途 | 文档入口 |
| --- | --- | --- |
| `src/` | Astro SSR 前台、极简 `/admin` 写作台、`/api/v1` 接口与核心服务 | [架构说明](./docs/ARCHITECTURE.md) · [产品设计](./docs/PRODUCT.md) |
| `cli/` | 零运行时依赖的独立 `melos` CLI 与原生 `melos mcp`（stdio）入口 | [CLI 与 MCP 指南](./docs/CLI.md) |
| `public/` | 品牌资产、前端增强脚本、离线图表与内置 iOS 快捷指令 | [后台使用](./docs/ADMIN-REQUIREMENTS.md) |
| `deploy/` | 生产升级期 503 自动刷新页与宝塔 Nginx 反代回退模板 | [完整运维手册](./docs/DEPLOYMENT.md) |
| `examples/` | 可直接复制体验的完整示例内容目录（含离线图表展示文） | [3 分钟极速部署](./docs/QUICKSTART.md) |
| `docs/` | 部署、API、CLI/MCP、主题契约与生产验收文档 | [HTTP API 文档](./docs/API.md) · [主题契约](./docs/THEME-REQUIREMENTS.md) |

## 能力矩阵

管理员可以用 `melos config get` 和 `melos config set` 读取、在线预演和局部更新站点与主题配置，参见 [CLI 使用示例](docs/CLI.md#读取与修改站点及主题配置)。

| 能力域 | 覆盖内容 | 文档 |
| --- | --- | --- |
| **写作与内容发布** | 纯 Markdown + YAML 唯一真源；12 个可插拔模块（`posts`/`moments`/`pages`/`archives`/`taxonomy`/`search`/`rss`/`seo`/`comments`/`analytics`/`links`/`photos`）；定时发布、多级分类树、离线 Mermaid / Flowchart / PlantUML / Markmap / KaTeX 交互视口 | [PRODUCT.md](./docs/PRODUCT.md) |
| **全站埋点与数据** | 零 PII 自动埋点（文章/动态点赞、15s 有效停留心跳、滚动深度、曝光/点击/完读、外链/代码复制、实时在线人数）；7×24 热力图与多维报表；等长区间对比（`analytics compare`）；内置零依赖离线 `ip2region_v4.xdb` 归属地；历史访问量增量导入 | [ADMIN-REQUIREMENTS.md](./docs/ADMIN-REQUIREMENTS.md) |
| **SEO 与安全防护** | 百度主动推送 + IndexNow + `/llms.txt` + 旧链接自动兼容与自定义 301 重定向；首次安装生成随机后台入口（固定 `/admin` 返回 404）；TOTP 两步验证；IP/CIDR 封禁白名单、爬虫分类与自定义 UA 访问策略 | [DEPLOYMENT.md](./docs/DEPLOYMENT.md) |
| **AI 原生控制面** | 完整 `/api/v1` REST API、单文件 `melos` CLI、原生 `melos mcp`（stdio）；`read` / `publish` / `manage` 三级权限、`--dry-run` 预演、`Idempotency-Key` 幂等与 `ETag`/`If-Match` 乐观锁；内置 iOS 快捷指令 | [CLI.md](./docs/CLI.md) · [API.md](./docs/API.md) |
| **主题生态与运维** | 内置 `ink`（默认）与 `minimal` 主题，支持旗舰杂志风主题 [Aria · 咏叹](https://github.com/daniellauyu/melos-theme-aria) 后台 **3 秒免重启热更新**与一键回滚；`melos sync pull` 远程同步、成对备份恢复与静态 HTML 快照导出 | [THEME-REQUIREMENTS.md](./docs/THEME-REQUIREMENTS.md) |

> **范围与边界说明**：Melos 专注于**单站点个人发布与可审计的 AI 运营闭环**。内容目录（`CONTENT_DIR`）与运行态目录（`STATE_DIR`）物理隔离，无需配置 MySQL/PostgreSQL/Redis，也不引入第三方统计脚本；它并非面向多租户团队协作的重型 CMS。

## 快速开始

根据你的目标选择最合适的接入方式：

| 你想做什么 | 接入方式 | 适合人群 |
| --- | --- | --- |
| 3 分钟在服务器跑起博客（已内置 Aria 主题） | [Docker Compose 部署](#1-docker-compose-3-分钟部署推荐) | 绝大多数自托管站长 |
| 让 Codex / Claude / Cursor 直接管理博客与分析数据 | [原生 MCP 服务](#2-ai-agent-接入原生-mcp) | AI 编程工具与 Agent 用户 |
| 在终端发文章/动态、查报表、做远程数据同步 | [独立 CLI](#3-独立-cli-终端运营) | 开发者与自动化脚本 |
| 用 iOS 快捷指令或外部工作流发动态/调接口 | [开放 REST API 与快捷指令](#4-开放-rest-api-与-ios-快捷指令) | 移动端随手记 / Webhook |
| 本地源码二次开发、定制或安装独立源码主题 | [本地源码运行](#5-本地源码运行与主题安装) | 主题作者与贡献者 |

### 1. Docker Compose 3 分钟部署（推荐）

官方镜像 `ghcr.io/daniellauyu/melos:latest` 已内置 **Aria · 咏叹** 旗舰主题，免装 Node、免编译（详见 [3 分钟极速部署](./docs/QUICKSTART.md)）：

```yaml
# docker-compose.yml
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
# 1. 启动服务
docker compose up -d

# 2. 浏览器访问服务器 3000 端口的 /admin/setup 完成初始化（30 秒）

# 3. 后续升级 Melos 核心
docker compose pull && docker compose up -d
```

> 登录后台「系统管理 → 版本与更新（`/admin/updates`）」即可一键热更新 **Aria** 主题，**3 秒生效且无需重启容器**。宝塔反代、升级期 503 自动刷新页与宿主机一键升级脚本见 [完整运维手册](./docs/DEPLOYMENT.md)。

<details>
<summary>复制给 Agent：让 AI 帮我用 Docker 部署并检查健康状态</summary>

```text
请帮我在当前目录创建 Melos 的 docker-compose.yml（使用镜像 ghcr.io/daniellauyu/melos:latest，挂载 ./content:/app/content 和 ./state:/app/state，映射 3000:3000，设置 TRUST_PROXY=true），启动容器后检查本地 3000 端口的 /healthz 是否返回正常，并告诉我初始化路径。
```

</details>

### 2. AI Agent 接入（原生 MCP）

在站点后台「系统管理 → 命令行与 MCP」安装 `melos` CLI 并登录后，一行命令生成主流 Agent 的 MCP 配置：

```bash
# 登录站点（支持多站点 profile）
melos login https://blog.example.com --admin-url "$MELOS_ADMIN_URL"

# 生成 Codex / Cursor / Claude MCP 配置
melos mcp config codex
melos mcp config cursor
melos mcp config claude
```

<details>
<summary>复制给 Agent：接入 Melos MCP 后直接做一次站点体检</summary>

```text
请使用已接入的 Melos MCP 工具：
1. 调用 whoami 和 analytics_summary 查看最近 7 天站点 PV/UV、热门文章与停留时长；
2. 检查待审核评论（comment_list）和 SEO 推送覆盖率（seo_push_status）；
3. 汇总一份简洁的运营周报，并给出 3 条可执行的优化建议（先不要执行写操作）。
```

</details>

### 3. 独立 CLI 终端运营

```bash
# 文章、动态与局部 SEO 管理（支持 --dry-run 预演）
melos post create ./article.md --json
melos post update POST_ID --settings-file settings.yml --dry-run
melos moment create "今天记录一点生活。" --publish --json

# 评论审核、SEO 推送与安全策略
melos comment list --status pending --json
melos seo push --unpushed --limit 20 --json
melos security hits --range 7 --json

# 多维运营报表、等长区间对比与远程全量同步（自动排除生产凭证）
melos analytics report --group-by path --json
melos analytics compare --path /archives/hello.html --from 2026-12-08 --to 2026-12-14 --baseline-from 2026-12-01 --baseline-to 2026-12-07 --json
melos sync pull --to ./data/backup-prod --yes
```

完整命令、权限分级与 MCP 工具清单见 [CLI 与 MCP 指南](./docs/CLI.md)。

### 4. 开放 REST API 与 iOS 快捷指令

首次安装完成页会一次性展示 `API_TOKEN`（可在后台轮换）。所有 `/api/v1/*` 接口均支持 Bearer Token、限流、`Idempotency-Key` 幂等创建与 `If-Match` / `ETag` 乐观锁更新：

```bash
curl -X POST https://blog.example.com/api/v1/moments \
  -H "Authorization: Bearer <API_TOKEN>" \
  -H "Idempotency-Key: demo-moment-0001" \
  -H "Content-Type: application/json" \
  -d '{"content":"今天记录一点生活。","images":["https://img.example.com/photo.webp"],"tags":["生活"],"draft":false}'
```

iPhone 用户可直接导入内置的 [发文字动态](./public/shortcuts/melos-text.shortcut) 或 [发图文动态](./public/shortcuts/melos-photo.shortcut) 快捷指令（运行中站点也可从 `/shortcuts/` 下载）。完整端点说明见 [HTTP API 文档](./docs/API.md)。

### 5. 本地源码运行与主题安装

本地开发需要 Node.js `>= 22.23.4`：

```bash
git clone https://github.com/daniellauyu/melos.git
cd melos
npm ci
npm run dev
```

默认监听 `http://localhost:4321/`（初始化向导 `/admin/setup`，健康检查 `/healthz`）。如需在源码模式安装独立 [Aria 主题](https://github.com/daniellauyu/melos-theme-aria)：

```bash
npm run theme:install -- ../melos-theme-aria
npm run check && npm run build && npm start
```

> 卸载主题可执行 `npm run theme:remove -- aria` 并重新构建，系统自动回退内置 `ink` 主题并保留原配置。

## 界面预览

| Aria 旗舰主题博客首页 | Melos 管理后台工作台 |
| :---: | :---: |
| ![Aria 旗舰主题博客首页](./docs/images/quickstart/08-blog-home.png) | ![Melos 管理后台工作台](./docs/images/quickstart/03-admin-dashboard.png) |

| 主题库一键切换 Aria | 后台版本管理与 Aria 3 秒免重启热更新 |
| :---: | :---: |
| ![主题库一键切换 Aria](./docs/images/quickstart/05-theme-library.png) | ![后台版本管理与 Aria 3 秒免重启热更新](./docs/images/quickstart/07-aria-hot-updated.png) |

## 配置与常用脚本

| 环境变量 | 用途 | 默认值 |
| --- | --- | --- |
| `HOST` / `PORT` | Node 生产服务监听地址与端口 | `0.0.0.0` / `3000` |
| `CONTENT_DIR` | 内容目录（Markdown、评论、品牌资源、`site.yml`） | `./content` |
| `STATE_DIR` | 状态目录（凭证哈希、统计、访问日志，须独立于 `CONTENT_DIR`） | `./state` |
| `TRUST_PROXY` | 是否信任反代转发头（`X-Forwarded-*`） | `false` |
| `MELOS_LOG_LEVEL` / `MELOS_LOG_FORMAT` | 结构化访问日志级别与格式（`text` / `json`） | `info` / `text` |

<details>
<summary>展开查看完整 npm 脚本清单</summary>

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动本地开发服务（默认端口 `4321`） |
| `npm run check` | 运行 `astro check` 与 `tsc --noEmit` 类型检查 |
| `npm test` | 运行 Vitest 自动化单元测试 |
| `npm run build` | 构建 Astro SSR 服务与独立 CLI 到 `dist/` |
| `npm run test:integration` | 生产服务集成测试与离线静态快照验收 |
| `npm start` | 启动生产服务（`node dist/server/entry.mjs`） |
| `npm run admin:entry` | 读取现有 `STATE_DIR` 对应的随机后台入口 |
| `npm run admin:reset-password` | 本地重置管理员密码（可选 `-- --reset-two-factor`） |
| `npm run export -- ./melos.json.gz` | 导出内容、配置、评论与品牌资源归档 |
| `npm run import -- ./melos.json.gz ./restored-content` | 校验并恢复内容归档到新目录 |
| `npm run export-static -- http://127.0.0.1:4321 ./static-output` | 生成可独立托管的静态 HTML 快照 |

</details>

## 参与贡献与开源协议

欢迎通过 [Issues](https://github.com/daniellauyu/melos/issues) 反馈问题或提交 Pull Request，贡献规范见 [CONTRIBUTING.md](./CONTRIBUTING.md)，安全漏洞披露见 [SECURITY.md](./SECURITY.md)，完整版本演进见 [CHANGELOG.md](./CHANGELOG.md)。

本项目基于 [MIT License](./LICENSE) 开源。欢迎自由使用、修改与二次分发，请保留原始版权与许可声明，也欢迎在站点页脚保留 Melos 署名。
