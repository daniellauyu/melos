# Changelog

All notable changes to Melos will be documented in this file.

## [Unreleased]

- 评论和楼中楼沿用侧栏友链样式。已审核友链的头像角标按展示位置分别使用香槟金（首页）与绿色（内页），保留等级与自定义徽章。

### Added

- 新增管理权限专用的 `melos config get/set` 和 `/api/v1/config`，支持站点及主题设置的局部更新、在线预演、版本冲突校验、主题字段检查和敏感 SEO 字段隐藏。
- 新增 `melos comment update <id> --target <target> --author-url <url>` 命令，并扩展 `PATCH /api/v1/comments` 支持在 `If-Match` 校验下更新或清空已有评论的 `authorUrl`。

### Fixed

- 补齐 `site get` 的 `llmsTxtEnabled` 和 ETag；屏蔽 `site set` 预演输出中的百度、Bing 和 IndexNow 密钥。
- 修复已审核友链作者在存在无 `visitorKey` 的历史迁移评论时，成长等级仅统计新站 `visitorKey` 评论数的问题：对匹配友链域名的评论合并统计全站同域名历史评论数，确保新老评论共同计入等级。

## [0.1.46] - 2026-12-19

### Added

- 新增侧栏最新评论友链标识配置 `themeOptions.aria.aside.recentCommentFriendStyle`，可保存文字徽章、头像角标、昵称图标或头像描边。旧配置默认保留文字徽章。
- 校验四个可选值，覆盖外观导入后保留设置、主题隔离与非法输入测试。需配合 Aria 0.1.11 的设置页面及侧栏模板。

## [0.1.45] - 2026-12-19

### Changed

- **重构中英文 README 结构与 AI Agent 接入引导**：参考现代化开源项目文档范式，新增顶部自托管双色 SVG 彩色徽章栏、页内目录锚点、仓库结构表、能力矩阵与边界说明、「你想做什么 → 接入方式」场景路由表，以及可直接复制给 AI Agent 的部署/体检提示词块，并折叠完整 npm 脚本清单提升首屏可读性。
- **正文封面、动态配图与灯箱图片兼容图床防盗链**：将 `CoverImage.astro`、`PostFeedCard.astro`、`MomentCard.astro`、`Article.astro`、`Base.astro` 灯箱以及 `public/cover-image.js`、`public/post-feed.js` 中的 `referrerpolicy` 由 `no-referrer` 调整为 `strict-origin-when-cross-origin`（与站点响应头一致，仅发送来源 Origin 而不泄露路径），使开启「不允许空 Referer」防盗链的自建图床可正常加载；管理后台响应头及访客评论/友链头像继续保持 `no-referrer`。
- **拆分动态点赞埋点事件（`moment_like`）**：将动态页点赞上报由复用 `like`（「文章点赞」）拆分为独立的 `moment_like`（「动态点赞」），在 `src/schema/analytics.ts` 与 `public/reader-enhance.js` 中同步区分文章与动态互动统计，并补充单元测试。

### Fixed

- 动态列表点赞事件使用卡片的详情路径，避免被统计接口按列表路径过滤。新增模拟点击及上报内容回归测试。
- 后台和 CLI 在移除尾斜杠前校验旧路径，避免将含空格的错误规则写成有效路径。后台、CLI 和 API 拒绝仅尾斜杠、查询参数或片段不同的站内自跳转。读取历史配置时保留原规则，路由跳过此类自跳转。

- **修复 MCP 启动时 `siteSettingsPatchSchema` 转换 JSON Schema 报错导致 CI 失败的问题**：移除 `permalinkRedirectSchema` 中的 Zod `.transform()`（Zod v4 的 `z.toJSONSchema()` 不支持 `transform`，导致 `melos mcp` 启动即退出），改为在 `parseRedirectLines`、`/api/v1/site`、CLI `site set` 及路由匹配阶段统一执行尾部斜杠规范化，并补充 `z.toJSONSchema(siteSettingsPatchSchema)` 单元测试防止回归。

## [0.1.44] - 2026-12-17

### Added

- **REST API 开放固定链接与 301 重定向配置**：`GET /api/v1/site` 响应新增 `permalinks`（`legacySlugRedirect` 与 `redirects`）并纳入 `ETag` 乐观锁计算；`PATCH /api/v1/site`（需 `manage` 权限）支持局部更新 `permalinks.legacySlugRedirect` 与 `permalinks.redirects`，复用与后台一致的去重、防自循环、防拦截系统路径及 200 条上限校验。
- **CLI 与 MCP 支持推送 301 重定向规则**：
  - `melos site set` 新增 `--legacy-slug-redirect true|false`、`--redirects-file FILE|-`（纯文本规则文件或标准输入，兼容 `->`、`=>`、`|` 与 `#` 注释，格式与后台文本框完全一致）以及可重复传入的 `--redirect "旧路径 -> 目标路径"`，同时兼容 `--settings-file`（YAML/JSON）与 `--dry-run` 预演。
  - MCP `site_get` / `site_set` 同步支持读取和更新 `permalinks` 字段。
- **共享规则解析与文档同步**：抽出共享解析函数 `parseRedirectLines` 供后台设置页与 CLI 复用；同步更新 `docs/CLI.md`、`docs/API.md`、`README.md` 及单元测试。

## [0.1.43] - 2026-12-17

### Added

- **后台「旧链接兼容与 301 重定向」配置**：在 `/admin/settings?tab=permalinks` 新增 `permalinks.legacySlugRedirect` 开关（默认开启）与 `permalinks.redirects` 自定义 301 规则文本框（最多 200 条，支持 `->`、`=>`、`|` 分隔符及 `#` 注释，表单校验失败返回 `422` 并保留用户输入）。
- **旧站链接自动 301 兜底**：当常规路由未命中且开启兼容开关时，自动将含大写字母/下划线的历史文章链接（如 `/archives/Life_is_a_practice.html`、根路径 `/Old_Post.html`）301 跳转至对应已发布文章的规范 URL（严格排除草稿），将无后缀独立页（如 `/about`）301 跳转至规范页面地址，将 `/sitemap.html` 301 跳转至 `/sitemap.xml`，并保留查询参数。
- **精确自定义规则优先**：后台自定义 301 规则优先于自动兼容兜底，自动忽略旧路径尾斜杠，严格禁止自循环、重复旧路径以及拦截 `/`、`/admin*`、`/api*`、`/healthz*`。

## [0.1.42] - 2026-12-16

### Fixed

- **修复文章阅读数延迟一拍显示的问题**：调整 `src/middleware.ts` 访问统计计数时机，使访客进入文章页时当前页面的阅读数即时体现最新计数，不再延迟到下一次刷新才更新；补充集成测试验证。

## [0.1.41] - 2026-12-16

### Changed

- **管理员访问文章正常计入 PV 与阅读量**：调整 `src/middleware.ts` 统计过滤条件，使站长登录状态下浏览文章也能正常计入 PV 与文章阅读量，方便实时核对数据表现。

## [0.1.40] - 2026-12-16

### Fixed

- **修复 RSS 统计口径**：修正 `src/middleware.ts` 对 RSS 请求的统计归类逻辑，使 RSS 订阅访问与常规页面 PV、在线人数及埋点默认当天统计口径保持一致，并补充集成测试。

## [0.1.39] - 2026-12-16

### Changed

- **对齐 PV 与在线人数统计口径**：统一 `src/middleware.ts`、`src/services/presence.ts`、`src/pages/api/presence.ts` 与 `src/store/access-logs.ts` 中的访客统计口径，减少仪表盘与实时在线数据的偏差。
- **优化后台埋点明细默认展示**：`/admin/events` 默认展示当天埋点记录，并增强 `src/store/telemetry.ts` 查询与聚合能力。
- **优化评论图片上传栏显示**：调整 `src/components/Comments.astro` 与 `src/services/comment-editor.ts`，根据 Imgur 图床配置状态更清晰地控制评论上传工具栏展示，补充多项单元测试。

## [0.1.38] - 2026-12-16

### Added

- Added `/llms.txt` markdown site index endpoint (with `seo.llmsTxtEnabled` toggle in Admin SEO settings and static export support), excluding drafts, scheduled posts, and `noindex` content.
- Added `301` legacy redirects for `/page/<N>`, suffixless `/archives`, `/categories`, `/tags`, `/journals`, `/links`, and `/tags|categories/<term>/page/<N>`, plus case-insensitive canonical tag fallback redirects.
- Added `reload` flag tracking to client telemetry beats and Admin visit details/CSV export to distinguish page refreshes from intra-site navigation.

### Changed

- `upgrade.sh` and `upgrade-linux-arm64.sh` now automatically remove the uploaded archive, checksum file, and upgrade script after a successful upgrade (opt out with `MELOS_KEEP_INSTALLER=1`).

## [0.1.37] - 2026-12-16

### Added

- Added `GET /api/v1/traffic-policy/hits`, `melos security hits`, and MCP `security_hits` to return site-timezone policy hit summaries (`counts`, `rules`, `byRule`) and full diagnostic hit records (`ip`, `region`, `userAgent`, `policyRule`, `policyPath`) for `manage`-authorized callers.
- Added `--policy`, `--policy-rule`, `--ip`, and `--redact` options to `melos analytics logs` (and corresponding `ip` / `redact` parameters to `/api/v1/analytics/logs` and MCP `analytics_logs`).

### Changed

- `GET /api/v1/analytics/logs` (JSON, `manage` scope), `melos analytics logs`, and MCP `analytics_logs` now return full diagnostic request fields by default for automated analysis and enforcement, while `redact=1` / `--redact`, NDJSON export, `/admin/access-logs?export=1`, and `melos sync pull` remain redacted.

## [0.1.36] - 2026-12-16

### Added

- Added configurable crawler categories, custom User-Agent rules, IPv4/IPv6 allowlists, and independent RSS enforcement. Crawler rules start disabled. Admin shows observed, blocked, and rate-limited requests with filterable counts and hit details.
- Added separate AI use preferences to robots.txt, including Google-Extended, Applebot-Extended, GPTBot and OAI-SearchBot, and partial traffic policy updates via `melos security set` with dry-run and ETag support.
- Added individual page visits in Admin telemetry with entry and exit times, same-site source paths, dwell time, maximum scroll depth, and User-Agent. The detail dialog shows structured fields and related navigation, and CSV export includes scroll depth.

### Changed

- Admin IP buttons open a popover for copying or blocking the address. Telemetry keeps both **Details** and **Open** available, with **Open** linking to the visited page in a new tab.

## [0.1.35] - 2026-12-15

### Added

- Per-URL Baidu & IndexNow push status tracking (`STATE_DIR/seo-pushed-urls.json`), incremental `--unpushed` / `--limit` CLI push flags, and Admin content list badges (`百度✓` / `IN✓`) with push coverage summary.
- Search Engine Landing Pages & Keyword Insights (`GET /api/v1/seo/keywords`, `melos seo keywords`, MCP `seo_keywords`), including optional Bing Webmaster API Key sync in `/admin/settings?tab=seo` and keyword/landing-page breakdown in `/admin/analytics`.

### Fixed

- Fixed Markdown `**...**` / `*...*` delimiter scanning in `src/utils/markdown.ts` when adjacent to CJK characters and Chinese/fullwidth punctuation (e.g. `一套**「...」**的`, `**（...）**`, `**“...”**`).

## [0.1.34] - 2026-12-15

### Added

- Added Baidu active push (`data.zz.baidu.com`) and IndexNow (`api.indexnow.org`) search engine submission in Admin SEO Settings (`/admin/settings?tab=seo`), automatic `/{indexnowKey}.txt` verification route, auto-push on publishing posts/pages (`autoPushOnPublish`), one-click bulk push with recent push history (`STATE_DIR/seo-push-history.json`), `/api/v1/seo/push`, CLI (`melos seo status`, `melos seo push`, `melos site set --baidu-push-* --indexnow-*`), and MCP tools (`seo_push_status`, `seo_push`).

### Fixed

- Search crawler (`kind === 'crawler'`) `404` responses now preserve the original requested `pathname` in access logs instead of collapsing to `/404`, enabling accurate broken-link diagnostics for `aliases` 301 redirects.

## [0.1.33] - 2026-12-15

### Added

- Added **Reply and publish** for pending comments in Admin. It approves the original comment and publishes the owner reply together. **Save reply** remains available for replies that should wait for moderation.
- Added IP / IPv4 CIDR blocklist & allowlist enforcement in Traffic Policy (`/admin/traffic-policy`), right-click quick IP ban across Access Logs, Telemetry Events, Comments, and Online Visitors, plus full API (`/api/v1/traffic-policy`), CLI (`melos security get|block|unblock|allow|unallow`), and MCP tool (`security_get`, `security_block_ip`, `security_unblock_ip`) support.
- Added offline GeoIP region & ISP column (`归属地 / 运营商`) to Admin Online Visitors (`/admin/analytics`) and server-side offline GeoIP backfill for legacy `"未知地区"` public comments.
- Added `comment.hideOwnerInRecent` setting (Admin Comment Settings + `/api/v1/site`) to hide owner comments from Recent Comments, and visitor anti-owner-impersonation protection against spoofing the site owner's name, email, or site URL.
- Added `post.showShare` article share button (`分享文章`) in article detail pages with per-post SEO share summary and thumbnail support; CLI (`melos site set --show-share`, `melos post create/update --seo-description --seo-og-image --cover --description`) and MCP controls; publishing posts automatically populates `seo.description` (from summary/excerpt) and `seo.ogImage` (from banner cover, site logo, or built-in default mark) when omitted.
- Release builds now produce offline bundles and GHCR images for both Linux AMD64 and ARM64, using the same Aria revision.

### Fixed

- Owner comment and reply avatars now fall back to the site `/logo` instead of the generic default visitor avatar.
- Visitor self-deleted comments in `/admin/comments` now display `用户已自删` instead of `已移除`, and public comments no longer show a misleading `已编辑于` timestamp when moderated.
- The host upgrader attempts to restore the previous service if backup or deployment fails. With a download proxy, it verifies the archive against the checksum fetched directly from GitHub before running the GitHub-hosted upgrade script.
- Login can complete if its telemetry record cannot be written. Session analytics retain the same session as a visitor navigates between pages.
- Aria hot-update asset URLs use the package digest. Reinstalling a package with the same version number refreshes cached assets when the package changes.

## [0.1.32] - 2026-12-14

### Added

- Self-contained `deploy/503.html` upgrading page (zero external resources/scripts/favicon requests, 5s auto-refresh with CSS countdown bar, dark mode & reduced-motion support) plus Baota Nginx fallback template (`deploy/nginx-baota-fallback.conf`) and automatic sync during `upgrade.sh`.
- Admin Version Management page (`/admin/updates`) with GitHub Release checking for Melos core and Aria theme, plus independent Aria runtime hot-update (`STATE_DIR/theme-overrides/aria/`, `/theme-overrides/[theme]/[...asset]`) supporting one-click GitHub pull, offline `.tar.gz` upload, SHA-256 verification, and instant rollback without container restart.
- Mouse wheel zoom, drag-to-pan, and mobile two-finger pinch-to-zoom for the frontend image lightbox (`#melos-lightbox`).

### Fixed

- Backfilled legacy `"未知地区"` comment regions in `/admin/comments` using offline `ip2region_v4.xdb` IP lookup.

## [0.1.31] - 2026-12-14

### Added

- Built-in zero-dependency offline `ip2region_v4.xdb` in-memory IP geolocation (`src/utils/geoip.ts`, `scripts/update-geoip.sh`), powering comment region blocking, region-based moderation, comment region badges, session telemetry, and admin access log locations without external APIs or CDN headers.
- Structured HTTP access logging middleware (`src/utils/logger.ts`) with startup validation for `MELOS_LOG_LEVEL` and `MELOS_LOG_FORMAT` (`text`/`json`), status-based log levels, debug downgrade for healthy `/healthz`, `/api/presence`, and `/api/beat`, and strict query/header stripping.
- Session-level dwell telemetry (`POST /api/beat`, `src/store/telemetry.ts`, `src/services/telemetry-report.ts`) with 15s active-dwell heartbeats, 5m idle pause, 30m session rollover, `Sec-GPC: 1` redaction (resolving region before clearing IP), per-hour anti-abuse limits, 60s/4h caps, daily JSONL snapshots with `SIGTERM`/`SIGINT` flush, and `sessions` summary in `GET /api/v1/analytics` (CLI & MCP).
- Dedicated admin pages for Operation Logs (`/admin/logs`), Telemetry Events (`/admin/events` with detail dialog, per-page dwell bars, raw JSON, IP quick-filter, and safe CSV export), and upgraded multi-tab Analytics (`/admin/analytics`: Overview with 7×24 activity heatmap and 3-column Geo/Referrer/Device distributions, Login with failed-IP drill-down, and Content dwell rankings).
- Mobile pinch-to-zoom and two-finger pan support for inline and fullscreen Markdown diagrams without blocking single-finger page scroll.
- One-click release packing and GitHub Release publishing (`release.mjs pack` / `publish`), server-side `scripts/upgrade-from-github.sh`, `.github/workflows/release.yml`, and authenticated server version reporting in `GET /api/v1/whoami` / `melos whoami`.

## [0.1.30] - 2026-12-14

### Added

- Added admin-only access log details with IP, location, User-Agent, received Referer, language, navigation source, and UTM parameters. GeoIP can use trusted proxy headers or a local GeoLite2 City database.
- Added a source domain filter and responsive access log details, with date filters using the site timezone.

### Fixed

- Recorded IPs on eligible public requests while keeping distinct visitor IP counts scoped to successful browser page visits. Log exports, management API responses, and sync snapshots redact visitor details.

## [0.1.29] - 2026-12-14

### Fixed

- Disabled HTTP keep-alive socket reuse in `scripts/test-integration.mjs` so long synchronous CLI/MCP subcommand sequences in CI cannot reuse server-closed connections (`UND_ERR_SOCKET`).

## [0.1.28] - 2026-12-14

### Added

- Added `GET /api/v1/sync/export` (`manage` scope) and standalone CLI command `melos sync pull` to sync full site content, configuration, comments, branding assets, and non-sensitive analytics/logs to a local directory or archive while strictly excluding production secrets and credentials.

## [0.1.27] - 2026-12-14

### Added

- Added an admin view of online visitors with their latest heartbeat, IP address, browser, device, and referral domain.
- Added unique visitor IP counts for retained access logs and an exact IP filter in the admin log viewer.

## [0.1.26] - 2026-12-14

### Added

- Added offline, lazy-loaded Markdown diagram and math rendering for Mermaid, Flowchart.js, PlantUML, Markmap, and KaTeX with a unified interactive viewport (zoom, pan, fullscreen, source toggle, SVG download, dark/light theme repaint, mobile non-overlapping toolbar, and single-diagram error fallback).
- Added unit tests (`tests/markdown-diagrams.test.ts`) and a comprehensive showcase post in `examples/content/posts/`.

## [0.1.25] - 2026-12-14

### Fixed

- Updated README CLI examples to invoke the installed `melos` command directly and fixed `analytics compare` flag names (`--baseline-from` / `--baseline-to`).

## [0.1.24] - 2026-12-14

### Changed

- Rewrote Chinese and English READMEs to highlight Melos's AI-native positioning, automatic full-site telemetry, open REST API, CLI, and MCP operations.
- Linked the footer `Melos` attribution in the standard shell to the Melos GitHub repository.

## [0.1.23] - 2026-12-14

### Added

- Added MIT `LICENSE` and standalone repository metadata.

### Fixed

- Preserved existing page `body`/`description`/`draft` and post `seo.title`/`seo.noindex` on partial `PATCH` / CLI / MCP updates.
- Normalized IPv4-mapped IPv6 and IPv6 addresses in traffic policy allowlists, preserved real-path access logs in `observe` mode, and avoided skipping `/admin-*` public slugs.
- Added static export coverage for `/comment-env-icons/` and enforced `[hidden]` visibility rules so disabled dynamic controls stay hidden offline.
- Removed remaining non-compat Aria hardcoding from admin system pages, brand upload redirects, and `reader-enhance.js`.

## [0.1.22] - 2026-12-14

### Added

- Portable Docker deployment bundles with paired content and state backups, health-checked rollback, and independent GitHub Release updates for Melos and Aria.
- Incremental historical analytics imports that preserve existing visits and prevent a backup from being counted twice.
- RSS and Sitemap request statistics, crawler and public access logs, analytics dimensions, and configurable access policies.
- Site SEO, announcement, analytics, and content operations through the CLI and MCP. See the [production acceptance test plan](docs/PRODUCTION-ACCEPTANCE.md).

## [0.1.21] - 2026-12-13

### Added

- Post settings confirmation before publishing in the admin console, including scheduled publication.
- Category multiselect, tag suggestions, cover preview, and editable post metadata with Chinese descriptions and presets.
- CLI `--settings-file` for post settings updates, including partial SEO updates that preserve the body and other SEO fields.

### Changed

- New installations require a chosen administrator username and show a generated admin URL once, along with the API token. Fixed `/admin` URLs return 404 after setup.
- Existing installations get a generated path in their existing state directory. Read it locally with `npm run admin:entry`. CLI browser authorization uses the saved admin URL.

## [0.1.20] - 2026-12-13

### Added

- Starry-sky background pattern configuration and import/export support.

## [0.1.19] - 2026-12-13

### Added
- Decoupled source theme architecture with versioned `theme.json` manifest, `scripts/install-theme.mjs`, host compatibility checks, and automatic fallback to built-in themes when a source theme is absent.
- Generic `--melos-*` CSS custom property contract for shared layouts and components, removing theme-specific CSS couplings from Melos core.
- Full content backup/restore (`exportContent` / `restoreContent`) with brand asset preservation and disaster-recovery tests.
- Revision-based `ContentRepo` query cache (with automatic scheduled-publish invalidation) and event-driven `fs.watch` + debounced low-frequency reconciliation in `watchContent`.
- Manual deployment guide (`docs/DEPLOYMENT.md`) covering Docker Compose, Node.js, Baota Panel, HTTPS, backup migration, and rollback.
- Standalone CLI, `/api/v1` scheduled publishing status alignment, 12-module isolation, and static HTML snapshot export.

### Fixed
- Static export pagination links, theme asset collection, and offline markup sanitization.
- Content API module-disabled 404 consistency and scheduled post visibility across admin, API, RSS, Sitemap, and search.

## [0.1.18] - 2026-12-11

- Configurable permalinks and pseudo-static routes.
