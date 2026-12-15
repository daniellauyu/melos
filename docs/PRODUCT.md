# Melos · 产品与技术设计文档

> 生活如诗，文字如歌。

版本：V2.3 Astro 极简自托管基线 | 品牌：`melos`

后台扩展见 [后台与 CMS 需求](./ADMIN-REQUIREMENTS.md)，主题配置、主题包和文件工作台见 [主题系统需求](./THEME-REQUIREMENTS.md)，基于 `/api/v1` 的命令行工具与 AI Agent 接入规划见 [Melos CLI 与 AI 接入规划](./CLI-PLAN.md)。文档区分当前基线与待实现功能。

## 1. 产品定位与背景

Melos 是一个**极简、Markdown 原生、无数据库、单服务自托管**的个人内容发布系统。名称源自希腊语 μέλος，意为歌曲、旋律。此前项目名称 Inkrail、Yukisa 均不再使用。

用户此前使用 Hexo，认可其轻量与纯文本 Markdown 资产掌控感，但不喜欢手动构建和部署链路，且 Hexo 功能过于基础，许多能力依赖外部服务，配置全部靠手写 YAML，成本较高；目前使用部署于宝塔的 Halo，认可打开 `/admin` 直接发布、一键切换主题的顺手体验，但认为 Halo 整体偏重、依赖数据库，且受第三方主题停止维护困扰。

Melos 的目标是做成一个**“极简无数据库版 Halo”**，同时保留 Hexo 的文件与 Markdown 优势：
- 像 Halo 一样顺手：打开自带的极简 `/admin`，直接写文章/发动态、点发布、一键切换自研主题，**秒级生效**。
- 像静态博客一样轻量：无数据库，所有内容直接以 Markdown + YAML 文件保存在服务器本地 `content/` 目录，随时可读、可拷、可迁移。
- 功能内置：搜索、RSS、Sitemap、归档、标签等默认能力随站点提供，不依赖外部服务。
- 原生为手机写作预留通道：同一服务内置 REST API，支持 iOS 快捷指令或未来手机客户端随时发布微博式短动态（Moments）与文章。
- 本地秒起、部署极简：本地 `npm run dev` 即可启动，宝塔上用 Node 项目或 Docker 即可上线，首次访问 `/admin` 完成安装。

### 1.1 已确认核心需求

- **基于 Astro 开发**：采用 Astro 的 SSR 模式（Node adapter），主题使用 Astro 组件自主开发，不使用第三方主题。
- **单一轻量服务端**：前台展示、极简 `/admin`、手机发布 `/api/v1` 运行在同一个 Node 进程中。
- **纯 Markdown 文件唯一存储**：不引入数据库（不使用 MySQL/PostgreSQL/SQLite）。`/admin` 与 `/api/v1` 直接读写服务器本地 `content/` 目录中的 `.md` 与站点数据文件，配合内存索引缓存实现毫秒级读取与秒级生效。
- **极简自研 `/admin`**：去掉 Pages CMS、Decap CMS 等第三方 Git CMS 及 OAuth 复杂链路。`/admin` 聚焦高频核心动作：内容发布管理（文章/动态/页面）、一键切换主题、站点信息与模块开关配置。
- **首次安装向导**：参照 WordPress 初次安装的方式。首次访问 `/admin` 时，用户填写站点标题、管理员用户名与密码，不需要初始安装码或环境变量。
- **自主多主题热切换**：自主开发多套主题放于 `src/themes/`。在 `/admin` 切换主题即更新站点数据并刷新缓存，前台立即生效，无需重新构建。
- **内置手机发布 API**：提供 `/api/v1/*` 接口，支持手机随时发布与管理短动态（Moments）及文章（Posts），适配 iOS 快捷指令与未来移动客户端。
- **复用已有图床**：文章和动态仅保存图片 URL，不自建图床，不将日常内容图片混入代码仓库。图床通过可替换的适配器接入，首个适配器为简单图床（EasyImage 2.0）。
- **功能模块可开关**：文章、动态、页面、归档、分类标签、搜索、RSS、SEO 等非核心功能均可在后台开关；关闭后对应路由、导航与脚本不生效，原始数据保留。
- **宝塔简单部署**：无需 GitHub Webhook、构建队列或外部托管平台；支持本地 `npm run dev` 一键启动，以及宝塔 Node 项目或 Docker Compose 快速上线。

### 1.2 明确不做的事（Non-Goals）

不做多租户 SaaS、多用户权限中心、第三方插件市场、运行时任意代码热加载、第三方主题商店、重型可视化拖拽建站、自研富文本编辑器、自研图床，也不在初期引入复杂 monorepo 分包。

### 1.3 核心设计原则

- **内置优先，数据全本地**：搜索、RSS、Sitemap、SEO（站点级与单篇级）、归档、标签、分页、代码高亮、TOC 等默认功能内置实现；**评论与访问统计同样自研，不依赖第三方服务，数据均以本地文件形式保存**（无数据库：评论保存在 `content/comments/` 随内容可导出，统计聚合数据保存在 `state/analytics/`）。
- **零外部运行时依赖**：站点渲染与 `/admin` 只依赖本机服务、`content/` 与 `state/`。字体、脚本、样式全部自托管；图床图片是唯一允许的外部资源。图床不可用时仅图片降级，不影响正文；自研评论、统计在后台关闭后不残留任何脚本、路由或标签。
- **配置全部在后台完成**：站点信息、SEO 配置、导航、主题、模块开关、图片域名白名单通过 `/admin` 表单编辑；文章与页面的单篇 SEO 字段在编辑页折叠表单填写，用户不需要手写 YAML 或环境变量。Frontmatter 由表单生成。
- **数据即文件，搬家即复制**：`content/` 是全部内容数据来源，换服务器、换域名均有明确流程（§11.4）。
- **长期可运行**：运行时版本与依赖锁定，并支持导出与归档（§11.5）。

## 2. 产品范围与演进概览

| 能力 | 规划范围（M0–M5） | 后续按需 |
|---|---|---|
| 博客文章（Posts） | 首页、列表、详情、分页、Markdown 渲染、代码高亮、TOC、单篇 SEO、旧链接重定向 | 系列专栏、相关文章 |
| 短动态（Moments） | 分页时间线、单条永久链接、九宫格图片预览、发布/编辑/删除、评论与点赞 | 原生手机客户端 |
| 独立页面（Pages） | 关于、友链等可配置独立页、单页 SEO | 自定义页面布局 |
| 极简后台（`/admin`） | 首次安装向导、密码登录、文章/动态/页面管理、一键切换主题、站点/SEO 与模块配置 | 批量导出、快捷草稿箱 |
| 手机 API（`/api/v1`） | Token 鉴权、Moments/Posts CRUD、幂等与冲突校验、iOS 快捷指令 | 独立 App、官方 CLI 与 AI Agent 接入（M6） |
| 主题与扩展 | 多套自研主题热切换、归档/标签、站内搜索、RSS/Sitemap/站点与单篇 SEO、本地自研评论与统计（默认关闭） | 更多自研主题 |
| 运维与迁移 | 本地一键启动、宝塔 Node / Docker 部署、导出与备份、纯静态快照 | 其他博客导入 |

## 3. 总体架构

```mermaid
flowchart TD
  Browser[访客浏览器] --> Nginx[宝塔 Nginx 反代]
  AdminUser[博主浏览器 /admin] --> Nginx
  Phone[手机 快捷指令 / App] --> Nginx
  Phone -. 上传图片 .-> Media[已有图床]
  Nginx --> App[Melos 单一服务：Astro SSR + Node]
  App --> Cache[内存内容索引与缓存]
  App <--> Files[本地 content/ Markdown + 站点数据]
  App --> State[本地 STATE_DIR 安装状态与凭证哈希]
  App --> Themes[src/themes/ 多套自研主题]
  Files -. 可选定时备份 .-> Backup[宝塔备份 / 私有 Git 备份]
  Media --> Browser
```

- **唯一内容真源**：服务器本地 `content/` 目录下的 Markdown 文件、站点数据文件以及（M4 启用后的）自研评论本地文件。
- **状态目录**：`STATE_DIR` 保存安装状态、管理员密码哈希、会话密钥、API Token 哈希、幂等记录、图床配置以及（M4 启用后的）自研统计聚合数据，位于 `content/` 之外，不进入 Git 或导出包。
- **站内搜索**：浏览器保留最近 12 条关键词，可逐条删除或清空。开启访问统计后，后台「数据统计」可查看热门关键词和最近 100 条搜索记录。
- **内存索引层**：服务启动时扫描 `content/` 建立内存索引（文章、动态、页面、分类、标签、归档、别名映射）；通过 `/admin`、`/api/v1` 写入文件或检测到本地文件变动时刷新索引，读取无需反复解析磁盘。
- **渲染与主题层**：Astro SSR 在请求时根据站点数据中的 `theme` 选择对应主题组件渲染，切换主题与修改内容秒级生效。
- **管理与接口层**：`/admin`（Cookie 会话认证）与 `/api/v1`（Bearer Token 认证）共用同一套内容服务与 Schema 校验层，保证写入格式完全一致。
- **故障隔离**：外部图床与可选的本地扩展模块（自研评论、自研统计）均独立于正文主链路之外，其异常或关闭不得阻断服务启动或正文渲染。

## 4. 工程目录结构（单项目极简布局）

坚持单包结构，不提前拆分空 monorepo：

```text
melos/
├── src/
│   ├── pages/                  # Astro 页面路由（SSR）
│   │   ├── index.astro         # 首页
│   │   ├── posts/              # 文章列表与详情
│   │   ├── moments/            # 动态时间线与永久链接
│   │   ├── browse/             # 归档、分类、标签、搜索、友链、相册
│   │   ├── comments/           # 留言板与评论提交端点
│   │   ├── [slug].astro        # 独立页面（避开保留路由）
│   │   ├── admin/              # 后台页面：安装向导、登录、内容、主题、菜单、设置等
│   │   └── api/v1/             # 手机与外部客户端 API（Astro endpoints）
│   ├── components/             # 公共展示组件（首页、菜单、轮播、评论等）
│   ├── layouts/                # 公共布局（Base.astro、Admin.astro）
│   ├── middleware.ts           # 会话鉴权、安全响应头、模块路由守卫、操作日志与 PV
│   ├── config.ts               # 环境变量读取与校验（CONTENT_DIR、STATE_DIR、TRUST_PROXY）
│   ├── schema/                 # 内容 Schema、站点设置 Schema、菜单/评论/主题包校验
│   ├── services/               # 运行时组装、后台/API/图床/导入/评论/邮件服务
│   ├── store/                  # 文件读写、原子写入、内存索引、文件监听、备份、状态存储
│   ├── modules/                # 模块注册与开关控制（posts/moments/pages/archives/taxonomy/...）
│   ├── themes/                 # 自研主题（内置 ink、minimal，可选安装 aria）
│   │   ├── ink/                # 主题 1：极简文学风
│   │   ├── minimal/            # 主题 2：清爽现代排版风
│   │   └── aria/                # Aria 安装副本，源码单独维护
│   ├── scripts/                # 浏览器端编辑器与表单脚本（由 Astro/Vite 打包）
│   └── utils/                  # Markdown 安全渲染、ULID、密码、TOTP、鉴权辅助
├── public/                     # 静态样式、前端交互脚本与示例主题包
├── scripts/                    # 本地运维 CLI 脚本（重置密码、内容备份/恢复、静态快照）
├── content/                    # 唯一内容数据目录（可导出、可迁移）
│   ├── site.yml                # 站点数据文件（含站点级 SEO），由程序读写，用户不手改
│   ├── posts/                  # 文章：<post_ULID>.md
│   ├── moments/                # 动态：<moment_ULID>.md
│   ├── pages/                  # 独立页面：<page_ULID>.md
│   └── comments/               # 自研评论本地存储（M4，按目标内容 ID 存放）
├── state/                      # STATE_DIR 默认位置，不进 Git、不进导出包
│   └── analytics/              # 自研访问统计本地聚合数据（M4）
├── tests/                      # 自动化测试（存储、Schema、模块开关、API 安全、主题切换、安装向导）
├── docs/
│   ├── diagrams/               # 架构图（SVG / PNG）
│   └── PRODUCT.md              # 本设计文档
├── astro.config.mjs            # Astro 配置（output: 'server'，Node adapter）
├── .env.example                # 部署环境变量占位示例（仅非敏感参数）
├── Dockerfile                  # 可选：一键容器化部署
├── docker-compose.yml          # 可选：挂载 ./content 与 ./state
├── package.json
├── tsconfig.json
├── AGENTS.md
└── README.md
```

## 5. 模块可插拔与主题热切换

主题迭代以 [主题系统需求](./THEME-REQUIREMENTS.md) 为准，覆盖按主题隔离的设置、本地声明式主题包和文件工作台。

### 5.1 模块机制

- 所有非核心功能通过统一模块注册表声明：ID、依赖声明、路由注册、导航贡献、头部/底部/文章页插槽贡献。
- 模块开关存放在站点数据的 `modules` 字段中，可在 `/admin` 直接开关并立即生效：
  - 关闭某模块后，**对应前台路由返回 404、导航自动移除、对应扩展脚本不输出**，而非仅靠 CSS 隐藏。
  - Astro SSR 模式下路由文件始终存在，因此由模块路由守卫（`middleware.ts`）根据开关返回 404。
  - 关闭模块**不删除** `content/` 下已有文件。
  - 所有非核心模块全部关闭时，站点仍可正常访问基础首页、404 与 `/admin`。
- 模块依赖缺失、循环依赖、路由冲突在启动与配置保存前即校验报错。

### 5.2 主题契约与一键切换

- 每个主题位于 `src/themes/<themeId>/`，由 Astro 组件实现统一 `MelosTheme` 契约（元数据 `id/name/description`，以及基础布局、首页/文章/动态/页面/归档/分类/404 渲染组件与样式）。
- 主题只消费标准化的内容数据、导航列表和模块插槽（`head`、`header:actions`、`home:sections`、`post:before-content`、`post:after-content`、`footer`、`body:end`），**禁止在主题中硬编码具体第三方评论或统计服务**。
- 内置主题在构建时一并打包。SSR 按站点数据中的 `theme` 字段选择渲染，因此切换主题**无需重新构建或重启**。切换时仅校验目标主题存在并原子更新站点数据，不改变任何文章内容或 URL。
- 内置 `ink` 和 `minimal` 两套自研主题，独立的 `aria` 双栏杂志主题可在构建前安装，并支持在后台安装、预览与回滚本地声明式 JSON 主题包。

## 6. 站点数据、安装状态与部署环境变量

严格分为三类：可编辑站点数据、安装状态与凭证、部署参数。

### 6.1 站点数据 `content/site.yml`

由程序读写，用户通过 `/admin` 编辑，不手改。格式为 YAML。以下为内容示意，不含任何密钥：

```yaml
title: melos
slogan: 生活如诗，文字如歌。
description: 个人写作与生活记录
url: http://localhost:3000
timezone: Asia/Shanghai
theme: aria
allowIndexing: true     # 是否允许搜索引擎索引（安装向导可勾选；关闭则全站 noindex 与 Disallow）
home:
  postsPerPage: 8
  postsPagination: load-more   # 可改为 numbered
comment:
  requireAudit: false           # true 时所有新访客评论先审核
  auditRegions: []              # 指定地区先审后发
  blockedRegions: []            # 指定地区关闭评论
modules:
  posts: true
  moments: true
  pages: true
  archives: true
  taxonomy: true
  search: false
  rss: false
  seo: true
  comments: false
  links: false
  photos: false
  analytics: false
nav: []                 # 留空则按启用模块自动生成；配置时不得指向已关闭模块的内部路由
mediaAllowedHosts: []   # 图床图片 URL 允许的域名白名单，留空表示不限制（在后台设置）
seo:
  titleTemplate: "%s · %site"        # 子页面标题模板，%s 替换为页面/文章标题，%site 替换为站点标题
  defaultDescription: ""             # 默认 SEO 描述，留空回退到 description
  keywords: []                       # 站点默认关键词（可选）
  defaultOgImage: ""                 # 默认社交分享封面图 URL（仅 http/https，可选）
  twitterHandle: ""                  # 可选，用于 Twitter/X Card（如 @username）
  robotsTxt: ""                      # 可选自定义 robots.txt 附加规则；留空按 allowIndexing 自动生成
```

### 6.2 安装状态与凭证（`STATE_DIR`）

`STATE_DIR` 默认为 `./state`，保存以下内容：

- 管理员密码哈希（使用 Node 内置 `scrypt`，不存明文）
- `SESSION_SECRET`（程序首次安装时随机生成）
- 随机后台入口路径（随安装状态一起保存）
- API Token 哈希（服务端只保存哈希，使用常量时间比对）
- 幂等记录、限流状态与运行日志
- 图床适配器配置（地址与 API Token）
- 自研访问统计本地聚合数据（`state/analytics/`，M4 启用后写入，不混入 `content/`）

该目录**不进入 Git、导出包或 `content/`**，需要单独备份并保管。

### 6.3 首次安装向导

参照 WordPress 初次安装的流程：

1. 服务首次启动时检查 `STATE_DIR` 中是否存在安装完成标记。未安装则 `/admin` 跳转到 `/admin/setup`。
2. 安装表单字段：
   - 站点标题（必填，写入站点数据 `title`）
   - 管理员用户名（必填，由安装者填写。`admin` 为保留值）
   - 管理员密码（必填，提供「显示」切换与「生成强密码」按钮；需满足下述强密码规则，不满足时不允许提交，并需二次确认一致）
   - 「允许搜索引擎索引」复选框（默认勾选，写入 `site.yml` 的顶层 `allowIndexing`）
3. 提交后程序生成 `SESSION_SECRET`、`API_TOKEN` 和随机后台入口。安装完成页只展示一次入口与 API Token，入口路径随 `STATE_DIR` 备份。
4. 安装完成后，固定 `/admin` 和 `/admin/setup` 返回 `404`。以后用随机入口访问后台。旧版升级或遗忘地址时，可在服务器使用原 `STATE_DIR` 运行 `npm run admin:entry` 读取路径。

**强密码规则（安装与后续修改密码共用，服务端强制校验，前端提示仅为辅助）**：
- 长度 12–128 个字符。
- 至少包含大写字母、小写字母、数字、符号四类中的三类。
- 不得包含管理员用户名（不区分大小写）。
- 不得为常见弱密码。弱密码判定（不区分大小写）：去掉末尾的数字与符号后，结果等于下列任一项即拒绝：`password`、`passw0rd`、`123456`、`12345678`、`123456789`、`1234567890`、`123456789012`、`111111`、`000000`、`123123`、`qwerty`、`qwertyuiop`、`1q2w3e4r`、`1qaz2wsx`、`abc123`、`iloveyou`、`admin`、`administrator`、`welcome`、`letmein`、`monkey`、`dragon`、`master`、`melos`、`wordpress`。
- 不得包含连续三位以上相同字符（如 `aaa`）。
- 密码仅以 scrypt 哈希保存，校验失败返回具体的未满足项，不记录明文密码到日志。

**安全说明**：
- 安装向导不使用初始安装码。因此在完成安装前，任何能访问服务的人都可以设置管理员密码。这与 WordPress 初次安装的方式一致，已确认接受此风险。
- 缓解措施：安装接口限流（同一 IP 每 10 分钟最多 10 次请求，超出返回 429）；服务部署后应立即完成安装；安装完成后向导永久关闭。
- **忘记密码**：在服务器本地执行 `npm run admin:reset-password`，需要服务器 shell 权限。重置后所有会话失效。
- **API Token 轮换**：在 `/admin` 中生成新 Token，旧 Token 立即失效。

### 6.4 部署环境变量

仅保留非敏感部署参数，且均有默认值：

- `HOST`（生产服务监听地址，如 `0.0.0.0` 或 `127.0.0.1`）
- `PORT`（生产服务端口，默认 `3000`；`npm run dev` 开发服务由 Astro 默认监听 `4321`）
- `CONTENT_DIR`（默认 `./content`）
- `STATE_DIR`（默认 `./state`）
- `TRUST_PROXY`（是否信任反向代理转发头，默认 `false`）
- `MELOS_PORT`（Docker Compose 宿主机映射端口，默认 `3000`）

`.env.example` 仅包含以上参数的占位示例。

## 7. 内容模型与文件规范

统一采用 **UTF-8 Markdown + YAML Frontmatter**；内容 Schema 与站点数据均以 YAML 定义和存储，写入前统一校验，写入采用“临时文件 + 原子重命名（atomic rename）”，避免并发或异常中断导致文件损坏。

### 7.1 Posts（`content/posts/<id>.md`）

```markdown
---
id: post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W
title: "我的第一篇文章"
slug: first-post
aliases: []
description: "文章简介"
createdAt: "2026-12-04T09:00:00+08:00"
updatedAt: "2026-12-04T09:00:00+08:00"
publishedAt: "2026-12-04T09:00:00+08:00"
draft: false
categories: [技术]
tags: [随笔]
cover: "https://img.example.com/cover.webp"
banner: auto               # 文章内页顶部封面，auto 跟随站点（默认关闭），show 显示，hide 隐藏
pinned: false              # 是否置顶
comments: auto             # auto / show / read-only / hide
template: minimal          # default 跟随主题，minimal 使用单栏阅读
metadata:
  - key: source
    value: "editorial"
    description: "来源"
seo:                       # 可选，在文章设置的 SEO 页签填写
  title: ""                # 自定义 SEO 标题，留空回退到 title
  description: ""          # 自定义 SEO 描述，留空回退到 description 或正文摘要
  keywords: []             # 自定义关键词，留空回退到 tags
  ogImage: ""              # 自定义分享图 URL，留空回退到 cover -> site.seo.defaultOgImage
  canonical: ""            # 可选规范链接（如跨站首发声明），留空使用本站永久链接
  noindex: false           # 单篇禁止搜索引擎收录，设为 true 时排除出 sitemap.xml
---
正文内容。
```

### 7.2 Moments（`content/moments/<id>.md`）

```markdown
---
id: moment_01JZ8Y4A1B2C3D4E5F6G7H8J9K
createdAt: "2026-12-04T09:00:00+08:00"
updatedAt: "2026-12-04T09:00:00+08:00"
publishedAt: "2026-12-04T09:00:00+08:00"
draft: false
tags: [生活]
---
今天记录一点生活。

![照片](https://img.example.com/photo.webp)
```

### 7.3 Pages（`content/pages/<id>.md`）

字段与 Posts 类似，包含 `id`、`title`、`slug`、`aliases`、`description`、`createdAt`、`updatedAt`、`publishedAt`、`draft`、可选 `seo` 对象（结构同 Posts）与正文。

### 7.4 核心内容约束

- **不可变 ID**：格式 `<类型>_<26位ULID>`（`post` / `moment` / `page`），文件名始终为 `<id>.md`，不随标题或 slug 修改。
- **固定链接与重定向**：文章列表默认使用 `/posts.html`，旧入口 `/posts/` 返回 301 并保留筛选、排序和分页参数。单篇文章默认使用 `/archives/[slug].html`，独立页面默认使用 `/[slug].html`，单条动态使用 `/moments/[id]`。在「博客设置 → 固定链接」可以选择文章链接类型、独立页面层级，并自定义归档、分类、标签、友链、相册、动态时间线的前缀和路径后缀。调整全站固定链接格式时，新地址立即生效，原格式返回 404。修改单篇文章或页面别名时，当前格式下的旧别名会返回 301。
- **草稿隔离**：草稿 `publishedAt` 可为空；发布时写入 `publishedAt`，编辑更新 `updatedAt`，撤回设 `draft: true` 并保留历史 `publishedAt`。所有草稿严格排除出公开页面、归档、分类标签、RSS、Sitemap 和搜索结果，仅 `/admin` 与已认证 API 可见。
- **排序与时区**：时间带时区偏移；展示统一按站点数据中的时区格式化；列表按 `publishedAt` 降序、`id` 降序稳定排序。
- **渲染安全**：Markdown 渲染默认禁用未清洗的原始 HTML 与 `<script>`，防止 XSS。
- **SEO 解析与回退链**：
  - 标题：`page.seo.title` → `page.title`（套用 `site.seo.titleTemplate`）→ 站点 `title`。
  - 描述：`page.seo.description` → `page.description` → 正文纯文本摘要 → `site.seo.defaultDescription` → `site.description`。
  - 文章分享缩略图依次使用单篇 `seo.ogImage`、文章封面、正文第一张可用于分享的图片、`site.seo.defaultOgImage` 和站点标志。后台「博客设置 → 文章」控制分享按钮，文章设置的 SEO 字段可覆盖分享摘要和缩略图。
  - 收录控制：当 `site.allowIndexing === false` 或 `page.seo.noindex === true` 时输出 `<meta name="robots" content="noindex, nofollow">` 并从 `/sitemap.xml` 排除；`/robots.txt` 根据 `site.allowIndexing` 与 `site.seo.robotsTxt` 动态输出。
  - 安全校验：URL 字段仅允许合法 `http:`/`https:`，所有 SEO 文本字段渲染前做严格 HTML 属性转义；关闭 `modules.seo` 后停止输出 `/sitemap.xml`、`canonical` 及 OG / Twitter Card 扩展标签（全站 `allowIndexing: false` 防收录元标签仍保留生效）。

## 8. 极简后台 `/admin`

菜单、内容列表、评论、导入、开发者选项和个人资料的详细流程见 [后台与 CMS 需求](./ADMIN-REQUIREMENTS.md)。

定位为**轻量单人控制台**，不做复杂后台框架，手机与桌面浏览器均可顺畅使用：

- **安装与认证**：首次访问 `/admin/setup` 进入安装向导（§6.3）。之后通过生成的随机后台入口使用管理员用户名与密码登录，签发 `HttpOnly`、`SameSite=Lax`（HTTPS 下 `Secure`）Session Cookie；登录限流策略为：同一 IP 第 5 次失败开始锁定，继续输错时依次锁 1、5、15、60 分钟；另设 15 分钟内累计 20 次失败的站点上限。锁定期间跳过密码与验证码校验，并返回 429 和 Retry-After。
- **内容管理**：
  - 文章 / 动态 / 页面列表（支持按状态筛选：已发布 / 草稿）
  - 简洁的 Markdown 编辑页（支持实时预览、粘贴图床 URL 插入图片、保存草稿、确认发布、撤回、二次确认删除；M3 起支持直传已配置图床）
  - 文章发布先打开设置弹窗，确认常规、封面、SEO、高级与元数据。定时发布同样逐篇确认。独立页面编辑器保留折叠式 SEO 设置。留空的 SEO 字段按回退链生成内容。
  - 动态支持无标题极速录入
- **配置原则**：站点信息、站点 SEO、导航、主题、模块开关、图片域名白名单全部通过表单完成，不要求手写 YAML 或环境变量。
- **外观与站点配置**：
  - **一键切换主题**：展示已内置主题卡片，点击即切换并立即生效
  - **站点信息**：编辑标题、Slogan、简介、站点 URL、时区、导航、图片域名白名单。单独配置全站 Logo，作者卡片与动态头像共用。固定地址为站点 URL 的来源加 `/logo`，更换全站 Logo 后该地址自动跳转到新图片。
  - **文章设置**：设置首页每页文章条数（3–40 篇）和翻页方式。默认点击「查看更多」在当前页追加，也可切换为数字分页。
  - **站点 SEO 设置**：配置允许搜索引擎索引开关、标题模板、默认描述、默认关键词、默认 OG 分享图、Twitter Handle、`robots.txt` 附加规则
  - **模块开关**：勾选开关各功能模块，保存后前台路由和导航立即同步变化
  - **评论设置**：支持全局审核、指定地区先审后发和单独的地区屏蔽。待审状态仅向作者的原浏览器显示，可撤回。公开后作者可删除，已有公开回复仍保留。访客提交和删除均在当前页处理。旧评论由博主在后台处理。
  - **API Token**：生成与轮换

## 9. 手机发布 API（`/api/v1`）

内置于主服务，以 Astro endpoints 实现，供 iOS 快捷指令、脚本或未来移动客户端使用：

| 方法 | 路径 | 功能 |
|---|---|---|
| GET / POST | `/api/v1/moments` | 分页查询 / 创建动态 |
| GET / PATCH / DELETE | `/api/v1/moments/:id` | 查询 / 编辑 / 删除动态 |
| GET / POST | `/api/v1/posts` | 分页查询 / 创建文章 |
| GET / PATCH / DELETE | `/api/v1/posts/:id` | 查询 / 编辑 / 删除文章 |
| GET / PATCH | `/api/v1/site` | 读取 / 部分更新站点基础信息和内置主题 |
| POST | `/api/v1/media/upload` | 图床上传代理（适配器见 §10） |
| GET | `/healthz` | 服务健康检查（无需认证，不暴露敏感信息） |

创建动态示例（适配 iOS 快捷指令）：

```http
POST /api/v1/moments
Authorization: Bearer <API_TOKEN>
Idempotency-Key: <client-uuid>
Content-Type: application/json
```
```json
{
  "content": "今天的随想。",
  "images": ["https://img.example.com/a.webp"],
  "tags": ["生活"],
  "draft": false
}
```

- **秒级生效**：写入本地 Markdown 文件并刷新内存索引后返回 `201 Created`（含 `id`、访问路径 `url` 及 `etag`）。
- **幂等保护**：支持 `Idempotency-Key`（记录在 `STATE_DIR`），同一键重试返回同一结果不重复建文件，同一键不同内容返回 `409 Conflict`。
- **并发保护**：更新与删除支持 `If-Match` / `ETag` 乐观校验，冲突返回 `412 Precondition Failed`。
- **安全边界**：所有 `/api/v1/*` 强制 Bearer Token 鉴权、请求体上限 1 MB、限流（每 Token 每分钟 60 次，超出返回 429）、统一 Schema 校验、严格路径白名单（防 `../` 路径穿越）、错误统一返回 `{ code, message, requestId }` 且日志脱敏不记录凭证。禁止任意远程 URL 抓取与任意 Shell 执行接口。
- **后续延伸（M6 规划）**：将基于 `/api/v1/*` 提供官方命令行工具 `melos`（支持终端发布与管理、结构化 JSON 输出、AI `SKILL.md` 及可选 MCP Server 模式），详见 [CLI-PLAN.md](./CLI-PLAN.md)。

## 10. 图片策略

- 复用用户已有图床，Markdown 正文、文章封面、动态图片仅保存远程 URL（图片数组写入 Moments 时转为标准 Markdown 图片语法）。
- 主题展示使用懒加载与降级占位；图床暂时不可用不影响正文阅读与服务启动。
- 删除文章或动态不自动删除远程图床图片，避免误删跨处引用的图片。
- 图床通过适配器接入。首个适配器为**简单图床（EasyImage 2.0）**，依据其公开的 API 说明：`POST {图床地址}/api/index.php`，multipart 字段 `image` 为图片文件，表单字段 `token` 为图床后台生成的 API Token；成功时读取 JSON 顶层 `url`。实例协议字段已核对，发布前还有真实上传联调。
- 评论图片单独使用预设的 Imgur 图床。管理员在附件设置保存 Imgur Client ID 后，访客可选择、粘贴或拖放上传。服务端从固定的 Imgur 上传接口取得图片链接，评论以 Markdown 保存 `i.imgur.com` 的 HTTPS 链接。
- 图床地址与 Token 在 `/admin` 的图床设置中配置，Token 仅保存在 `STATE_DIR`，不写入 `site.yml`、代码、日志或前端。
- 上传代理限制文件类型（jpg / png / webp / gif）与大小，图床请求超时 12 秒；失败时返回错误，已保存的内容不受影响。
- 删除文章或动态不调用图床的 `del` 接口，远程图片保留。
- 图片域名白名单在后台站点设置中配置（§6.1）。

## 11. 本地运行与宝塔部署

### 11.1 本地极速启动

```bash
npm ci
npm run dev
```

启动后即可访问（Astro 开发服务默认监听 `4321`；生产启动 `npm start` 或 Docker 默认监听 `3000`）：
- 前台：`http://localhost:4321/`
- 首次安装使用 `http://localhost:4321/admin/setup`，以后通过安装完成页展示的随机后台入口登录。
- 接口：`http://localhost:4321/api/v1/moments`

### 11.2 宝塔部署

Melos 支持 Docker Compose 和宝塔 Node 项目两种运行方式。Docker 部署复用生产镜像并通过数据目录持久化。Node 部署使用同一份构建产物和数据布局。两种方式均由宝塔 Nginx 处理公网域名与 HTTPS，应用监听回环端口。构建前同步已选用的源码主题。

安装、反代、首次初始化、迁移和版本切换的操作步骤见[宝塔手动部署教程](DEPLOYMENT.md)。

### 11.3 备份策略

- `content/`：内容数据，可用宝塔自带定时任务打包备份，也可用 `npm run export` 导出。
- `state/`：安装状态与凭证哈希，需单独备份并妥善保管。它不属于导出包，丢失后需要重新安装。
- 后续可按需增加一个可选定时脚本，将 `content/` 单向同步到私有 Git 仓库作为异地只读备份。

### 11.4 站点搬家与域名变更

- **搬家**：执行 `npm run export`，生成包含 `content/`、版本信息与 SHA-256 校验和的压缩包。导出包不含 `STATE_DIR` 中的密钥与密码哈希。通过 `npm run import -- ./melos.json.gz ./restored-content` 校验并恢复内容。在新服务上重新完成安装，配置管理员密码和 API Token。自定义主题包随状态目录备份，内容恢复后可重新安装。
- **域名变更**：在后台修改站点 URL 后，RSS、Sitemap、canonical 随之使用新域名。旧域名由宝塔 Nginx 整站 301 到新域名，路径保持不变。
- **验收**：在全新环境中用导出包恢复后，所有公开 URL 返回 200 或正确的 301，无内容丢失。

### 11.5 导出与长期可运行

- 锁定 Node 版本、Astro 版本与 lockfile；Docker 镜像可作为归档保存。
- 使用 `npm run export-static -- http://127.0.0.1:4321 ./static-output` 从本机实例生成公开页面的 HTML 与本地资源快照。评论提交、站内搜索和后台需要运行服务，远程图片继续引用原地址。

## 12. 数据导入

写作台已支持单篇 Markdown 导入，文章列表提供批量导入草稿入口。导入工具读取用户明确选择的 Hexo、Jekyll 或 Obsidian 文章，先解析和预览，再写入内容。字段映射和批量预演见 [Markdown 导入需求](./ADMIN-REQUIREMENTS.md#4-在写作时导入-markdown)。已提供用于恢复 Melos 导出包的 `npm run import`。Halo 整站迁移维持原有范围。

## 13. 开发里程碑

| 阶段 | 目标与交付 | 验收标准 |
|---|---|---|
| **M0 最小可运行版（MVP）** | 单包 Astro（SSR，Node adapter）+ TS 工程、`content/` 读写与内存索引、首次安装向导与 `admin:reset-password`、前台基础路由（首页/文章/动态/页面/404）、**2 套内置可切换主题**、极简 `/admin`（登录、发文章/动态、切换主题、站点/基础 SEO 与模块开关）、`/api/v1`（Moments/Posts CRUD + Token 鉴权 + 幂等）、基础测试 | `npm run dev` 一键本地启动；首次访问 `/admin` 完成安装；在 `/admin` 发文章/动态、配置基础 SEO 与切换主题刷新即生效；用 `curl` 调 API 能发布动态；关模块后路由与导航同步消失；check/test/build/preview 通过 |
| **M1 内容体验完善** | 归档、分类标签、分页、代码高亮、TOC、阅读时间、`aliases` 301 重定向、移动端响应式与亮暗模式、完整边界测试 | Markdown 渲染安全无 XSS；草稿零泄漏；旧 slug 自动 301；桌面与手机端阅读体验良好 |
| **M2 宝塔部署包** | `Dockerfile`、`docker-compose.yml`、生产配置指南、Nginx 反代示例、`/healthz` 健康检查、可选备份脚本、一键安装脚本、`npm run export` 导出命令（§11.4）、`npm run export-static` 纯静态快照（§11.5） | 本地 Docker 与宝塔环境均可一键启动，重启/升级不丢失 `content/` 与 `state/` 数据 |
| **M3 手机端与图床联调** | 已签名的 iOS 快捷指令模板、并发冲突（ETag）与限流加固、简单图床上传适配器（先核对实例 API） | 真机快捷指令发图文动态秒上线；重复请求不重复生成；冲突与无效 Token 正确拦截 |
| **M4 可插拔扩展** | 轻量站内搜索（基于内存索引）、RSS、完整 SEO 模块（`/sitemap.xml`、`/robots.txt`、OG/Twitter Card/JSON-LD 与单篇 SEO 覆盖）、本地无数据库自研评论（`content/comments/`）与自研统计模块（`state/analytics/`，默认关闭） | 关闭任一扩展后无残留脚本与路由；图床故障或扩展关闭不影响正文；评论/统计均本地文件落盘 |
| **M5 搬家与导入** | 通用导入（`npm run import`）、`npm run migration:report` 链接与内容校验报告、切换正式域名上线 | 文章数量/正文/图片/旧链接全部校验通过，保留回退路径 |
| **M6 Melos CLI 与 AI 接入** | 基于 `/api/v1/*` 的官方命令行工具 `melos`（多站点凭证管理、文章/动态/页面/图床/站点/主题/评论/统计管理、本地 `.md` 直发、`--json` 与语义化退出码、幂等与 ETag 护栏、AI `SKILL.md`、JSON Schema 导出及 `melos mcp` stdio 模式），详见 [CLI-PLAN.md](./CLI-PLAN.md) | 人类与任意 AI Agent 均可安全发布与管理博客，重试不重复建文、并发冲突可拦截、无明文 Token 泄漏 |

## 14. 待确认事项（后续阶段按需补充）

以下信息不阻塞 M0 本地开发，进入对应里程碑前再确认即可：
- **正式域名与部署方式**（M2 前提供）：部署方式建议默认宝塔 Node 项目，待确认
- **简单图床（EasyImage 2.0）真实上传联调**：使用后台配置的有效凭证核验实例写入
- **访问统计的功能细化**（M4）：已支持本地按日和按路径 PV，后续可评估 UV 等维度
- **内置主题的精细视觉偏好**：当前已交付 `ink`、`minimal`、`aria` 三套主题（Aria 独立维护）及声明式主题包，后续按审美持续迭代

### 友情链接申请与巡检

Aria 的「主题设置 → 主题外观」可设置像素或百分比内容宽度，顶栏和正文共用该宽度。页脚默认跟随内容宽度，并可在「导航与页脚」单独设为全宽。内容区设为 100% 时，文章卡片按可用宽度排布，每行最多 2、3 或 4 篇。「侧边栏与博主」可选择主侧栏位置和首页两栏或三栏布局，三栏模式可在另一侧展示分类目录和最近更新。

Aria 的「主题设置 → 导航与页脚」可配置分组导航、社交入口开关和友链预览数量。全站共用同一份友链预览，默认目标数量为 16 个，首页互链全部保留，不足时用内页友链补齐。社交账号从「代码块与社交」读取。开启「全站页脚展示友链」时，所有页面的上层页脚共用一排友链。关闭该选项或上层页脚后，仅在首页正文底部展示最多两行卡片，每行根据可用宽度展示 1 至 3 张。开启自动滚动时逐列切换，关闭或偏好减少动态效果时可手动滑动。桌面双栏布局中的站点统计、人生倒计时和标签云会一起吸顶，到正文底部时随页面滚走。

访客在友情链接页提交博客名称、地址、Logo、简介、展示位置和互链页面。提交前可单独检查反链。提交时验证通过的申请自动发布，其余申请进入人工审核，同一个博客域名只收录一条申请或友链。后台「友情链接」可以手动添加收藏、编辑链接，并对待审申请执行验证或人工通过。申请首页友链前，访客须在其博客首页添加本站友链，并填写域名首页作为博客地址（如 `https://example.com`，末尾可带一个斜杠）。互链页面固定使用该博客地址。反链检查从该地址开始，最终到达的页面也须为首页。首页友链同时显示在首页和友情链接页，内页友链显示在友情链接页。

来访排序使用请求的来源域名，访客点击对方博客中的本站链接后即时更新排名。首页互链固定排在内页友链之前，两组各按最近来访时间降序排列。页脚友链保持单排，放不下时默认横向循环滚动，可在「主题设置 → 导航与页脚」关闭「友链自动滚动」，关闭后仍可手动滑动或点击左右箭头，移入鼠标或键盘聚焦时暂停。来访时间和次数持久化到 `STATE_DIR/friend-visits.json`。匿名直达及来源被浏览器或对方网站隐藏的访问无法归因。后台友链列表展示可识别的来访次数、已审核的访客留言数和按当前规则计算的评论徽标。升级前仅保存最近来访时间的记录从零开始累计次数。

已发布的友链可正常访问。管理员标记为异常的友链在公开页的异常区显示，卡片禁止跳转，也从首页和随机访问移除。管理员标记为已失效的友链从公开页移除。

服务启动约两分钟后首次检查反链，之后每六小时运行一次。后台可单独或批量检查网站访问和反链，分别记录检查结果。批量巡检依次检查未被拒绝的友链，弹窗显示进度和当前网站。CLI 可用 `melos link check` 检查全部反链，或用 `melos link check <id>` 检查单条。未登记互链页面的老友链会尝试从博客页发现同域友链入口。管理员通过状态弹窗调整发布状态，也可确认删除友链。

巡检读取公开网页中的链接，也能读取 Mix Space 好友页的同站公开友链接口。检查需要解析公开 IPv4 并验证连接，可用 `FRIEND_CHECK_DNS` 单独指定巡检使用的 DNS。
