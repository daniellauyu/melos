# AGENTS.md — Melos

> 生活如诗，文字如歌。

## 1. 项目使命与工作范围

Melos 是基于 Astro（SSR 模式，Node adapter）与 TypeScript 的极简、Markdown 原生、无数据库、单服务自托管个人内容发布系统。阅读 [docs/PRODUCT.md](./docs/PRODUCT.md) 获取完整设计。统一使用名称 Melos（代码、目录、品牌字标 `melos`），禁止恢复 Inkrail/Yukisa 命名。当前文档为开发基线，不代表任何功能已实现。

未指定任务范围时，按当前里程碑（起点为 M0 最小可运行版本）执行最小清晰实现，不要一次性超前开发所有后续里程碑。先检查已有文件、Git 状态和实际脚本，不覆盖用户已有工作。

## 2. 不可违反的架构约束

- **单一轻量服务端**：使用 Astro（SSR 模式，Node adapter）与 TypeScript，博客前台、极简 `/admin`、手机发布 `/api/v1` 运行在同一轻量服务中；做到本地 `npm run dev` 一键启动、宝塔 Node 项目或 Docker + Nginx 反代极简部署。
- **纯 Markdown 文件唯一存储，无数据库**：`content/` 目录下的 UTF-8 Markdown + YAML Frontmatter 与 `content/site.yml` 是唯一内容真源。禁止引入 MySQL、PostgreSQL、SQLite 等数据库，禁止把内容迁入专有富文本格式。
- **内存索引 + 原子写入**：启动及变更时维护轻量内存索引缓存，写入本地文件必须采用原子写入（临时文件 + rename）并即时刷新索引，保证发布和切换主题秒级生效。
- **极简自研 `/admin`**：不引入 Pages CMS、Decap CMS 等第三方 Git CMS，不强依赖 GitHub 仓库、Webhook 构建队列或外部托管平台。`/admin` 只聚焦登录、内容发布管理（文章/动态/页面）、一键切换主题、站点基础信息与模块开关。
- **多主题热切换与解耦**：自主开发多套主题放于 `src/themes/`，使用统一渲染契约与插槽。禁止在通用布局或主题中硬编码具体第三方评论、统计服务。切换主题只改 `content/site.yml` 并即时生效，不改变内容和永久链接。
- **非核心模块可插拔**：`posts`、`moments`、`pages`、`archives`、`taxonomy`、`search`、`rss`、`seo`、`comments`、`analytics` 等通过统一模块注册机制控制。关闭模块必须关闭对应路由、移除导航并不输出其脚本，不能只用 CSS 隐藏；同时保留磁盘原始文件。所有非核心模块关闭时，首页、404 与 `/admin` 仍正常工作。
- **复用已有图床**：内容中只保存图片 URL；不自建图床，不把日常内容图片提交进代码仓库。M0 阶段仅支持 URL 插入，M3 按用户实际核对后的 EasyImage 2.0 实例 API 实现上传适配器，绝不凭猜测编造未验证的协议字段。
- **自研扩展本地存储与故障隔离**：评论（`content/comments/`）与访问统计（`state/analytics/`）在 M4 均采用无数据库本地文件自研实现，不依赖第三方服务；外部图床故障或可选模块关闭/异常不得阻断服务启动或正文渲染。

## 3. 工程与技术约定

- 采用单包 TypeScript（strict 模式）+ Node.js，不提前拆分空 monorepo、不堆砌空包或无用抽象层。初始化时核实本地 Node 版本，锁定依赖并提交 lockfile，不随意切换包管理器。
- 依赖方向清晰：`src/pages`、`src/middleware.ts`（路由层）→ `modules/themes` → `store/schema/utils`；`store` 和 `schema` 不反向依赖具体路由或主题。
- 配置分离：`content/site.yml` 存放可由 `/admin` 编辑的纯数据（标题、Slogan、当前主题、导航、模块开关、站点级 SEO 等）；敏感凭证（管理员密码哈希、`SESSION_SECRET`、`API_TOKEN` 哈希、图床 Token）与运行态聚合统计由首次安装向导或程序保存在 `STATE_DIR`（位于 `content/` 之外、不进入 Git 与导出包），绝不写入 `content/`、代码或日志。环境变量只用于 `PORT`、`CONTENT_DIR`、`STATE_DIR` 等非敏感部署参数；提供 `.env.example` 时仅写占位符。
- 优先纯函数、明确类型、可测试的小模块。
- **后台按钮图标**：`/admin` 的操作按钮统一使用语义明确的 SVG 图标，包含表单按钮、列表操作、分页和按钮样式的链接。图标放在文字左侧，保留可见的操作文字。关闭、菜单切换等纯图标快捷按钮须提供 `aria-label`，装饰性 SVG 标记 `aria-hidden="true"`。新增图标优先复用 `src/components/AdminIcon.astro` 与 `public/admin-icons.svg`。按钮状态变化时同步更新文字和对应图标。

## 4. 模块与主题开发规则

- 每个模块具备稳定 ID、依赖声明、配置开关、路由/导航/插槽注册及测试。注册与配置更新前校验重复 ID、依赖缺失、循环依赖、路由冲突与非法配置。
- 新增模块至少验证：启用、禁用、依赖缺失、路由冲突、全模块关闭时基础站可用。
- 新增主题必须实现统一 `MelosTheme` 契约，缺失插槽贡献时安全为空不抛错；切换主题无需重启或重新编译。

## 5. 内容模型与安全边界

- 内容目录为 `content/posts`、`content/moments`、`content/pages`（M4 扩展 `content/comments`），站点配置为 `content/site.yml`。字段以 `docs/PRODUCT.md` 为准：不可变 ID（`<type>_<26位ULID>`）、文件名 `<id>.md`、带时区时间、`draft`、`publishedAt`、`updatedAt`；Posts/Pages 有 `title`、`slug`、`aliases` 及可选 `seo` 对象（自定义标题、描述、关键词、OG 图、canonical、`noindex`），Moments 无必填标题。禁止根据标题变动重新生成永久 ID。
- 所有写入入口（`/admin`、`/api/v1`、本地文件加载）共用同一 Schema 校验。草稿严格排除在公开页面、归档、分类标签、RSS、Sitemap、搜索结果之外；设置 `seo.noindex: true` 或全站 `seo.allowSearchEngines: false` 的内容严格排除出 Sitemap 并输出 `noindex`。
- Markdown 渲染默认禁止或严格清洗原始 HTML 与脚本，防止 XSS。
- 文件读写严格限制在 `CONTENT_DIR` 白名单目录内，彻底防范路径穿越（`../`、符号链接逃逸等）。
- 外部图片 URL 校验合法协议（仅 `http:`/`https:`，按需支持域名白名单），禁止服务端任意远程 URL 抓取（SSRF）与任意 Shell 执行接口。

## 6. `/admin` 与 `/api/v1` 安全规则

- 本文的 `/admin` 代表后台内部路由。固定入口只供安装向导使用。安装后的外部请求使用由 `STATE_DIR` 保存的随机后台路径，固定入口返回 404。生成后台链接时使用当前安装的入口，公开接口只提供相对片段。
- `/admin` 使用密码登录 + 签名 `HttpOnly`、`SameSite=Lax` Cookie 会话，登录接口具备限流；修改操作具备 CSRF 防护。
- `/api/v1` 使用 Bearer Token 鉴权（常量时间比对或哈希校验），具备限流、请求体大小限制、统一错误结构 `{ code, message, requestId }`，日志严格脱敏不记录 `Authorization`、Cookie 或密码。
- 创建接口支持 `Idempotency-Key` 防重复创建（同键同请求幂等返回，同键异内容返回 409）；更新与删除支持 `If-Match` / `ETag` 乐观锁校验（冲突返回 412）。
- 删除内容不自动删除远程图床图片。

## 7. 工作流程与验证

1. 阅读 `docs/PRODUCT.md` 与本文件，检查 Git 状态及已有实现。
2. 明确当前里程碑与最小变更范围；未知外部依赖使用安全默认值或记录待办，不编造协议。
3. 为关键逻辑（Schema 校验、文件读写与原子写入、路径安全、草稿隔离、模块开关、主题切换、API 鉴权与幂等）编写自动化测试。
4. 使用项目真实脚本运行验证：根目录提供 `npm run dev`、`npm run check`、`npm test`、`npm run build`、`npm start`，不得声称已运行不存在的命令。
5. 检查路由、禁用模块隔离、草稿无泄漏、页面展示（桌面与移动端）及 `git diff`。
6. **提交与发版同步更新文档（强制规则）**：每次执行 `git commit`（含功能迭代、Bug 修复与版本发布）前，必须同步检查并更新相关文档，随同代码一起提交：
   - 更新 `CHANGELOG.md`：按版本号详尽记录本次新增、变更与修复内容（禁止跳过版本或漏记）；
   - 更新 `README.md` 与 `README.en.md`：同步当前源码版本号及受影响的核心能力说明；
   - 更新受影响的功能文档：如涉及接口、CLI/MCP、后台配置、部署运维、主题或产品设计变更，同步更新 `docs/API.md`、`docs/CLI.md`、`docs/ADMIN-REQUIREMENTS.md`、`docs/DEPLOYMENT.md`、`docs/THEME-REQUIREMENTS.md`、`docs/PRODUCT.md` 等对应文档。
7. 报告完成项、修改文件、执行命令及真实结果、未执行检查、风险和下一步，不伪造结果。

禁止未经授权的 `git reset --hard`、`git clean -fd`、强推、覆盖用户改动、删除历史内容或提交真实凭证与 `node_modules`。默认不 commit/push，除非用户要求。

## 8. 第一项任务：M0 最小可运行版本（MVP）

当用户确认启动 M0 时：
- 初始化单包 TypeScript（strict）+ Astro（SSR，Node adapter）工程，锁定依赖，提供 `dev`、`check`、`test`、`build`、`preview`、`start`、`admin:reset-password` 脚本与 `.env.example`、`.gitignore`、`README.md`。
- 实现 `content/` 读写存储层（原子写入、路径穿越防护、内存索引缓存）与共享 Schema（含站点级与单篇级 SEO 字段），内置示例 `site.yml`、文章、动态、页面。
- 实现最小模块注册与开关控制（`posts`、`moments`、`pages`）以及前台基础路由（首页、文章列表/详情、动态时间线/详情、独立页面、404）。
- 内置 2 套不同风格的自研主题（如 `ink`、`minimal`），支持从 `/admin` 一键切换并刷新即生效。
- 实现首次安装向导（站点标题、管理员用户名与密码、允许搜索引擎索引开关，参照 WordPress 初次安装，无初始安装码；安装完成页一次性展示随机后台入口，安装后固定 `/admin/setup` 返回 404）。
- 实现极简 `/admin`（登录、文章/动态/页面增删改发布与单篇 SEO 设置、切换主题、修改站点信息/站点 SEO 与模块开关）。
- 实现 `/api/v1`（Token 鉴权、Moments 与 Posts CRUD、幂等键支持）及 `/healthz`。
- 运行 `check`、`test`、`build` 并实际拉起本地服务验证前台、后台切换主题与 API 发动态。

## 9. Definition of Done

当前里程碑目标完成，测试与构建真实通过或明确说明阻塞原因；变更符合“单服务、无数据库、纯 Markdown、极简 Admin、多主题热切换、模块隔离与安全边界”原则；文档与代码一致；涉及已确认需求的架构变更必须先获得用户同意。
