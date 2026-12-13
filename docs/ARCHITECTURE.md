# Melos 整体架构设计

本文记录 Melos 的设计取舍、运行边界、各层职责和数据流，并保留 M0 阶段的设计基线。安装步骤见 [README](../README.md)，产品目标与里程碑见 [PRODUCT.md](./PRODUCT.md)。

## 1. 架构目标与取舍

Melos 面向个人自托管博客。站长可以从网页后台或手机发布，在服务器上保留可直接读取、备份和迁移的 Markdown 文件。这个目标决定了三个基础设计。

| 设计 | 原因 | 带来的约束 |
| --- | --- | --- |
| Astro SSR 单服务 | 访客页面、后台和 API 共用一套内容逻辑。发布后即可由下一次请求读到新内容，部署只需维护一个应用服务。 | Node 进程承担公开访问与写入服务。单实例停止时，三类入口会同时离线。 |
| Markdown 和 YAML 持久化，内存索引读取 | 文本可以独立于程序阅读和迁移。服务加载后复用解析结果，减少请求时的磁盘遍历。 | 索引随进程重建，内容目录由单实例管理。进程外文件变更由轮询监听（[`watch.ts`](../src/store/watch.ts)）定期检测并原子重载。 |
| 内容与运行状态分离 | 文章和站点配置可作为一组可迁移数据管理，登录凭证和运行记录按更严格的权限保存。 | 迁移时需要明确是否保留旧账号、会话密钥和 API Token，对应备份范围不同。 |

## 2. 系统边界与部署

```mermaid
flowchart LR
    V["访客、站长、手机客户端"] -->|"HTTPS"| N["可选 Nginx 反向代理"]
    N -->|"HTTP"| A["一个 Melos Node 进程"]
    V -.->|"本地可直接访问"| A
    A <-->|"内容与设置"| C["持久化 CONTENT_DIR"]
    A <-->|"凭证与运行状态"| S["持久化 STATE_DIR"]
    V -.->|"浏览器按 URL 加载图片"| I["外部图床"]
```

生产环境可以直接运行 Node 构建产物，也可以用 Docker Compose 挂载同样的两套数据目录。反代部署时，Nginx 负责 HTTPS 和域名入口，Melos 处理应用路由、鉴权与数据。正文中的外部图片由浏览器按 URL 拉取，图床故障时页面和正文仍可由 Melos 渲染。GitHub 仓库用于保存项目源码，日常发布发生在部署实例的数据目录。架构全景图另见 [`docs/diagrams/architecture.svg`](./diagrams/architecture.svg)（[`PNG`](./diagrams/architecture.png)）。

### 应用分层

请求从 Astro 中间件进入对应的公开页面、后台或 API。入口层处理 HTTP、权限和输出格式，服务层提供运行时与共用操作，Schema 定义数据规则，存储层负责磁盘文件和内存索引。主题和模块注册表分别提供展示配置与公开路由规则。

```mermaid
flowchart LR
    V["访客浏览器"] --> A["Astro SSR / Node"]
    B["管理后台浏览器"] --> A
    P["手机快捷指令或其他客户端"] --> A
    A --> M["请求中间件"]
    M --> F["博客前台"]
    M --> G["管理后台"]
    M --> I["发布 API"]
    F --> R["ContentRepo 和内存索引"]
    G --> R
    I --> R
    R --> C["content/ · Markdown 与站点 YAML"]
    F --> T["公共布局和内置主题"]
    G --> S["StateStore"]
    I --> S
    S --> D["state/ · 安装与运行状态"]
```

| 边界 | 职责 |
| --- | --- |
| 路由 → 服务 | 页面和端点解析表单或 JSON，按入口校验会话或 Token，最终输出 HTML 或 JSON。 |
| 服务 → Schema 与存储 | 后台和 API 复用校验规则与内容仓库，避免同一条内容因发布渠道不同而出现两种文件结构。 |
| 公开渲染 → 主题与模块 | 公开页面根据模块规则决定可访问内容，再由布局和主题样式完成展示。 |
| 存储 → 文件系统 | 路径限制、写入和索引更新集中在存储层，页面和主题通过仓库读取数据。 |

## 3. 代码地图

| 位置 | 职责 |
| --- | --- |
| [`astro.config.mjs`](../astro.config.mjs)、[`package.json`](../package.json) | 配置 Astro SSR、Node adapter 和开发、测试、构建、启动命令。 |
| [`src/config.ts`](../src/config.ts) | 读取内容目录、状态目录和反向代理信任设置。 |
| [`src/middleware.ts`](../src/middleware.ts) | 应用统一的请求检查、安全响应头及前台模块路由守卫。 |
| [`src/pages/`](../src/pages/) | Astro 文件路由。公开页面、后台表单、API、主题样式和健康检查都从这里进入。 |
| [`src/layouts/`](../src/layouts/) | `Base.astro` 负责公开页面的 HTML 外壳、导航和主题样式。`Admin.astro` 负责后台布局。 |
| [`src/services/`](../src/services/) | 组装运行时，封装后台表单、API 和公共页面的共用逻辑。 |
| [`src/schema/index.ts`](../src/schema/index.ts) | 用 Zod 定义内容元数据、站点设置及 API 输入规则，提供类型和校验。 |
| [`src/store/`](../src/store/) | 管理内容索引、Markdown 文件、站点 YAML 和安装状态。 |
| [`src/modules/registry.ts`](../src/modules/registry.ts) | 声明内容模块、路由和导航，处理开关与依赖检查。 |
| [`src/themes/`](../src/themes/) | 注册内置主题及其 CSS。 |
| [`src/utils/`](../src/utils/) | Markdown 渲染、密码处理、安全辅助函数和 ULID 生成。 |
| [`public/`](../public/) | 后台静态 CSS 和浏览器脚本，包括交互增强。 |
| [`scripts/`](../scripts/) | 本地运维脚本：`reset-password.ts`（重置密码与两步验证）、`content-backup.ts`（导出/恢复备份）、`export-static.ts`（静态快照导出）。 |
| [`tests/`](../tests/) | 存储、Schema、模块、密码和安全辅助逻辑的自动化测试。 |

Astro 按文件名匹配路由。公开的 `/posts/[slug]` 与 `/[slug]` 分别用文章 slug 和页面 slug 查找内容，`/moments/[id]` 用动态 ID。API 的文章和动态详情都使用内容 ID。路由把数据交给布局或序列化为 JSON，存储层无需了解页面结构或 HTTP 响应格式。

## 4. 数据模型与写入

| 数据 | 位置 | 用途 |
| --- | --- | --- |
| 文章、动态、独立页面 | `content/posts/`、`content/moments/`、`content/pages/` | 每条内容一个 Markdown 文件。YAML Frontmatter 保存 ID、时间、草稿状态等元数据，正文保留为 Markdown。 |
| 站点设置 | `content/site.yml` | 标题、Slogan、站点 URL、主题、导航、分类目录、日/夜间 Logo 与 Favicon 引用、允许索引开关和模块配置。 |
| 站点品牌图片 | `content/branding/` | 站长在后台上传的日/夜间 Logo 与 Favicon（经静态 SVG/光栅图校验，随内容备份迁移，通过 `/branding/:name` 不可变缓存分发，SVG 响应附带 `sandbox` CSP）。 |
| 安装和运行状态 | `STATE_DIR`，默认 `state/` | 管理员密码哈希、会话签名密钥、API Token 哈希、带 24h TTL 的幂等记录（`0o600`）及本地统计/埋点（内存缓存 + 延迟合并原子落盘）。完整迁移时与内容目录一起备份，状态备份应限制访问。 |
| 内容索引 | Node 进程内存 | 由磁盘内容建立，供列表、详情、站点设置和路由查找使用。 |

内容文件以带类型前缀的 ULID 命名，如 `post_<ULID>.md`。ID 表示内容身份，文章和独立页面的 slug 表示公开地址，因此编辑标题或 slug 时可以保留原文件身份。

### 初始化与索引

[`getRuntime()`](../src/services/runtime.ts) 在进程内首次需要运行时数据时初始化。它校验模块声明、读取目录配置，加载 `ContentRepo` 和 `StateStore`，并建立安装、登录和 API 限流器。并发请求共享同一个初始化 Promise，初始化失败后，后续请求可以重试。

[`ContentRepo`](../src/store/repo.ts) 扫描三个内容子目录，通过 [`frontmatter.ts`](../src/store/frontmatter.ts) 拆分 YAML 与 Markdown，并按内容类型和 ID 建立内存映射。列表排序、slug 和别名查找都在内存中完成。单篇无效内容会被记录并跳过，无效的站点配置会使初始化失败。手工修改磁盘文件后，[`watchContent()`](../src/store/watch.ts) 会定期检测文件元数据并在变更时先校验再原子重载索引。

### 内容写入

1. 后台表单或 API 解析输入，将内容交给 `ContentRepo`。仓库校验元数据，并检查 slug 和别名冲突。
2. 仓库生成或保留内容 ID，序列化 Frontmatter 和正文。文章或独立页面更新 slug 时，旧 slug 会保留为别名。
3. [`fs.ts`](../src/store/fs.ts) 集中处理内容路径约束与原子写入。写入先落到临时文件，再用重命名替换目标文件。仓库在磁盘操作成功后更新内存；删除同样先处理磁盘，再移除索引记录。

写入在同一个进程内串行，原子替换的范围是单个文件。当前部署模型是由一个 Melos 进程负责一份 `CONTENT_DIR` 和 `STATE_DIR`。

## 5. 前台渲染、模块与主题

- 首页通过内容仓库取已发布的文章和动态，再由 [`Base.astro`](../src/layouts/Base.astro) 统一输出站点标题、导航和页脚。公开详情页在显示正文或进行旧链接跳转前检查内容是否已发布。[Markdown 渲染器](../src/utils/markdown.ts) 关闭原始 HTML。
- 核心内容模块为 `posts`、`moments`、`pages`，可选模块提供归档、分类标签、搜索、订阅、站点地图、友链、相册、评论和本地 PV。关闭模块后，对应公开路由返回 404，默认导航和首页内容按开关生成。文章和动态的自定义导航按路由前缀过滤。后台与已鉴权的发布 API 仍能管理保存在磁盘上的内容。
- 内置 `ink`（新站默认）和 `minimal`，构建前可安装独立的 `aria`。`ink` 和 `minimal` 共用极简页面结构，`aria` 提供独立页眉、推荐分类、侧边双热力图与互动增强。后台设置保存 `site.yml` 的 `theme` 字段与按主题分组的 `themeOptions`，公共布局在 HTML 上挂载主题类，再请求 [`/theme.css`](../src/pages/theme.css.ts) 获取当前主题样式。切换已打包的主题无需重启或重新构建。
- 换配色、间距和字体时，优先看 [`src/themes/`](../src/themes/)。要改所有主题共有的页眉、页脚或导航，入口在公共布局。要引入不同的首页或文章结构，需要为 `MelosTheme` 增加组件层并接入相应路由。

内置主题通过注册表选择。本地 JSON 主题包由状态目录保存，可绑定内置布局并附带主题配置、CSS 和静态资源。内容目录只保存启用状态与站点配置。评论按目标的文件目录存放，SMTP 联系信息、图床凭证和统计独立存放于状态目录。

运行时定期检查 Markdown 和站点配置的文件元数据。磁盘内容变更时，先构建新索引并校验配置，再一次性替换当前索引。后台与发布 API 自身的写入仍即时更新索引。

## 6. 后台与 API 的请求流程

请求进入 [`middleware.ts`](../src/middleware.ts) 后先获取运行时，再进行适用的同源表单检查、后台安装和会话检查，以及公开路由的模块检查。后台和 API 各自在入口处理自己的凭证，内容仓库只负责数据。

### 后台发布

首次安装使用固定的 `/admin/setup`。安装完成后，`StateStore` 在 `STATE_DIR/state.json` 保存随机后台路径，完成页展示一次该路径和 API Token。中间件先匹配随机入口并检查会话，再把请求交给内部的 `src/pages/admin/` 文件路由。固定 `/admin` 及子路径返回 404。管理员通过密码登录获得签名会话 Cookie，写操作继续校验 CSRF。

文章编辑路由在[发布设置弹窗](../src/pages/admin/edit.astro)收到确认后才把草稿改为发布状态。路由验证请求并读取表单，[`services/admin.ts`](../src/services/admin.ts) 提供后台共用的表单与会话辅助逻辑。路由调用 `ContentRepo` 创建或更新内容。访客页随后从刷新后的索引读取已发布内容，草稿可通过后台和相应的已鉴权 API 管理。

源码主题可使用 `@melos/admin` 的 `adminHref(Astro.locals, path)` 生成实际管理地址。CLI 设备授权 API 只返回相对片段，CLI 从用户保存的后台入口生成授权 URL。

### 手机发布

文章和动态各有一组 [`/api/v1` 路由](../src/pages/api/v1/)。[`services/api.ts`](../src/services/api.ts) 负责 Bearer Token 校验、限流、请求体大小检查和统一错误响应。端点用 Schema 校验 JSON，调用内容仓库，再由 [`services/serialize.ts`](../src/services/serialize.ts) 转成 API 响应。

- 创建可携带 `Idempotency-Key`。同键同请求复用保存的响应，同键用于不同请求返回 `409`。幂等记录写入状态目录的 `idempotency.json`。
- 详情返回 `ETag`。更新与删除均可携带 `If-Match` 检查内容版本，冲突返回 `412`。
- 安装和登录使用本机状态目录，API Token 通过哈希校验。[安全辅助函数](../src/utils/security.ts) 集中处理签名、来源检查和限流等逻辑。

## 7. 从哪里开始改

| 想改什么 | 先看哪里 |
| --- | --- |
| 调整文章列表或详情页 | [`src/pages/posts/`](../src/pages/posts/) 和 [`services/view.ts`](../src/services/view.ts) |
| 新增内容字段 | [`schema/index.ts`](../src/schema/index.ts)、[`store/repo.ts`](../src/store/repo.ts) 和字段对应的编辑、显示、API 入口 |
| 调整首次安装或密码登录 | [`src/pages/admin/`](../src/pages/admin/)、[`services/admin.ts`](../src/services/admin.ts) 和 [`store/state.ts`](../src/store/state.ts) |
| 改主题样式或公共布局 | [`src/themes/`](../src/themes/) 或 [`layouts/Base.astro`](../src/layouts/Base.astro) |
| 加内容模块 | [`modules/registry.ts`](../src/modules/registry.ts)、[`middleware.ts`](../src/middleware.ts) 及对应的路由和测试 |
| 调整运行目录或容器部署 | [`src/config.ts`](../src/config.ts)、[`Dockerfile`](../Dockerfile) 和 [`docker-compose.yml`](../docker-compose.yml) |

## 8. 本地扩展与主题渲染

公开路由查询内容并处理可见性、分页和历史地址。主题渲染表选择首页、文章、动态、独立页面、发现和 404 组件，基础布局按当前主题选择页面外壳。声明式主题包沿用所绑定的内置组件和独立样式。

模块注册表声明插槽贡献，布局通过 `ModuleSlot.astro` 读取。RSS 在 `head` 输出发现链接，评论在正文之后渲染。模块关闭或插槽为空时输出为空。

评论和访问统计按模块启用，分别保存在内容目录与运行状态目录。图床上传通过适配器接入，正文保存图片 URL。

首页文章流共用同一套排序和分页计算。`home.postsPagination` 为 `load-more` 时由前端请求后续数据并追加，为 `numbered` 时由首页按 `page` 参数直接渲染。Aria 的后台快捷入口由服务端根据管理员会话决定是否输出。

评论 Markdown 按目标 ID 分目录保存。访客浏览器保存 HttpOnly 归属 Cookie，评论文件仅保存与评论 ID 绑定的校验值。视图在服务端筛选待审评论，评论页面按 Cookie 区分并禁止共享缓存。撤回和删除提交经过 CSRF 与归属校验，与审核共用评论写入队列。删除以原子写入更新状态并清除评论正文，公开主评论的 ID 可继续承载已有公开回复。
