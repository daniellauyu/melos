# Melos 接口设计

> 本文档描述 Melos 当前代码中已实现的全部对外接口与数据契约，覆盖 REST API、公开页面路由、后台、公开数据端点以及 Zod Schema。文档与 `src/` 实际实现保持一致；若与 `docs/PRODUCT.md` 冲突，以本文档（代码现实）为准，差异见文末「与 PRODUCT.md 的差异」。

- 技术栈：Astro（SSR，Node adapter）+ TypeScript（strict）
- 存储：`content/` 目录下的 Markdown + YAML Frontmatter（唯一真源，无数据库）
- 运行态：`state/` 目录（安装信息、会话密钥、API Token 哈希、幂等记录、操作日志），不进入 Git

---

## 1. 请求管线（middleware）

所有请求都经过 `src/middleware.ts` 的 `onRequest`，顺序如下：

1. **加载运行时** `getRuntime()`：加载内容索引、安装状态、限流器（进程级单例）。
2. **跨站表单防护**：非 `/api/v1/` 路径下，若判定为跨站表单提交（`isCrossOriginFormPost`），返回 `403`。
3. **后台门禁**包括首次安装向导和随机后台入口。
   - 未安装 → 重定向 `/admin/setup`（302）；
   - 已安装后访问固定 `/admin` 或其子路径返回 `404`。
   - 随机入口内校验会话 Cookie。未登录请求跳转到同一入口下的 `/login`，已登录请求注入 `Astro.locals.admin = { username, csrf }`。
4. **模块开关**：`moduleForPath(pathname)` 命中某模块且该模块被禁用 → 返回 `404`（核心路径除外，见 §9）。
5. **执行路由** `next()`；后台异常记录操作及 500 结果，其他请求异常记录 `request-failed`，随后抛出。
6. **后台操作审计**：记录每次登录表单提交、后台写入、已认证后台页面访问和 API 写入。日志区分成功、失败与锁定，保留 HTTP 结果、路由模板、可核验操作者及来源摘要。自动刷新日志与授权轮询不产生审计项。最近 500 条可在线查看，更早记录分批归档，并可下载完整历史。
7. **访问统计**：`GET` 且 `200` 且 `text/html`、非 `/admin|/api|/_astro`、未开 DNT、非 prefetch 且 `Astro.locals.skipAnalytics` 未置位（主题预览页 `/admin/theme-preview` 会置位以跳过统计）时，记录一次访问（需 `modules.analytics` 开启）。
8. **安全响应头**：所有响应追加 §2.4 的安全头。公开 HTML 按 Cookie 区分缓存。启用评论后的文章、动态、独立页面和留言板，以及管理员已登录时的公开 HTML，返回 `Cache-Control: private, no-store`。

---

## 2. 通用约定

### 2.1 基础约定

- 编码：UTF-8；JSON 响应 `Content-Type: application/json; charset=utf-8`。
- 时间：一律为**带时区偏移的 ISO 8601**，例如 `2026-12-04T09:00:00+08:00`（`timeSchema`）。
- ID：`<type>_<26 位 ULID>`，ULID 主体字符集为 Crockford Base32 `[0-9A-HJKMNP-TV-Z]{26}`（不含 `I/L/O/U`）。`type ∈ {post, moment, page}`；评论为 `comment_<ULID>`。
- 缓存：API 与动态内容响应默认 `Cache-Control: no-store`。

### 2.2 统一错误结构

所有 `/api/v1` 错误响应体为：

```json
{ "code": "not_found", "message": "动态不存在", "requestId": "a1b2c3d4e5f60718" }
```

- `requestId`：优先取请求头 `x-request-id`（须匹配 `^[A-Za-z0-9_-]{1,64}$`），否则生成 `sha256(时间+随机数)` 前 16 位。
- 错误响应不携带任何凭证、堆栈或内部路径信息。

### 2.3 错误码与状态码映射

| code | HTTP | 说明 |
|---|---|---|
| `unauthorized` | 401 | 缺少或无效 API Token（带 `WWW-Authenticate: Bearer`） |
| `bad_request` | 400 | 非法路径 / `Idempotency-Key` 格式错误 |
| `invalid_json` | 400 | 请求体不是合法 JSON |
| `unsupported_media_type` | 415 | 不支持的内容类型 |
| `payload_too_large` | 413 | 请求体超过 1 MB 上限 |
| `precondition_failed` | 412 | `If-Match` 与当前 ETag 不匹配 |
| `not_found` | 404 | 资源不存在 |
| `conflict` | 409 | 同一 `Idempotency-Key` 对应不同请求内容 |
| `validation_error` | 422 | Schema 校验失败（消息含首个错误字段路径） |
| `too_many_requests` | 429 | 超过限流（带 `Retry-After: 60`） |
| `upstream_error` | 502 | 上游（如图床）错误 |
| `unavailable` | 503 | 服务暂不可用 |
| `internal_error` | 500 | 服务器内部错误 |

> 注：`unsupported_media_type`（415）与 `upstream_error` / `unavailable` 实际只在图床上传（§4.5）中出现；JSON 端点不校验 `Content-Type`，`readJson` 直接按 JSON 解析请求体。

### 2.4 安全响应头

所有响应追加（`withSecurityHeaders`）：

```
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Content-Security-Policy: default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'
```

### 2.5 请求体大小限制

- `/api/v1`（JSON 端点）：`MAX_BODY_BYTES = 1 MB`（先查 `Content-Length`，再按实际字节复核），超限返回 `payload_too_large`。
- `/api/v1/media/upload`：不受 1 MB 限制，按 `site.media.maxFileSizeMB`（默认 10，范围 1–50 MB）限制，表单整体上限为 `maxFileSizeMB + 8 KB`，超限返回 `payload_too_large`。
- 评论表单：`24 KB`（`MAX_FORM_BYTES = 24000`），超限返回 `413`。

### 2.6 跨站表单防护

`isCrossOriginFormPost`（`src/utils/security.ts`）对非安全方法（非 GET/HEAD/OPTIONS）的表单类请求（`application/x-www-form-urlencoded` / `multipart/form-data` / `text/plain`）校验：

- 优先看 `Sec-Fetch-Site`：非 `same-origin` 且非 `none` → 拦截；
- 否则比对 `Origin` 与请求真实 Origin（`requestOrigin`，反代时信任 `X-Forwarded-Proto/Host`）。

命中即返回 `403`（`/api/v1` 不走此逻辑，改用 Bearer Token）。

---

## 3. 认证与会话

### 3.1 后台会话（Cookie）

- Cookie 名：`melos_session`（`SESSION_COOKIE`）。
- 值格式：`username|exp|sig`，其中 `sig = HMAC(SESSION_SECRET, "username|exp")`。
- 属性：`HttpOnly`、`SameSite=Lax`、`Path=/`、有效期 **7 天**；HTTPS 请求下置 `Secure`（`isHttpsRequest`）。
- 校验：过期、签名不符、用户名不符均视为无效。

### 3.2 CSRF 令牌

- `csrfToken = HMAC(SESSION_SECRET, "csrf|" + 会话签名)`，与会话绑定。
- 所有后台写操作表单须携带隐藏字段 `<input type="hidden" name="csrf" value="...">`。

### 3.3 API Token（Bearer）

- 请求头：`Authorization: Bearer <token>`。
- Token 格式：`mlt_` + 32 字节随机数的 base64url（安装时生成，可在 `/admin/settings` 重新生成）；校验时要求此前缀，再做 SHA-256 哈希常量时间比对。
- 校验：`state.verifyApiToken(token)`（哈希比对，常量时间）；未安装或 Token 无效 → `401 unauthorized`。
- 限流：以 `sha256(token)` 为键，**每 Token 每分钟 60 次**（`apiLimiter`），超限 `429`。

### 3.4 限流器一览

| 限流器 | 类型 | 键 | 阈值 |
|---|---|---|---|
| `apiLimiter` | 固定窗口 | Token 哈希 | 60 次 / 60 秒 |
| `apiAuthLimiter` | 固定窗口 | 客户端 IP | 30 次 / 10 分钟（`/api/v1` 鉴权失败路径） |
| `commentLimiter` | 固定窗口 | 客户端 IP | 5 次 / 10 分钟 |
| `setupLimiter` | 固定窗口 | 客户端 IP | 10 次 / 10 分钟 |
| `likeLimiter` | 固定窗口 | 客户端 IP | 30 次 / 10 分钟 |
| `trackLimiter` | 固定窗口 | 客户端 IP | 120 次 / 10 分钟 |
| `presenceLimiter` | 固定窗口 | 客户端 IP | 60 次 / 10 分钟 |
| `adminLogin` | 渐进锁定 | 客户端 IP 与站点总次数 | 同一 IP 第 5 次失败开始锁定，依次 1、5、15、60 分钟；站点 15 分钟内累计失败 20 次时锁 5 分钟 |
| `loginFailures` | 失败锁定 | 客户端 IP | 已登录后的密码和两步验证设置，15 分钟内失败 5 次时锁 15 分钟 |

客户端 IP 解析（`clientIp`）：仅当 `TRUST_PROXY=true` 时按 `TRUST_PROXY_HOPS`（默认 `1`）从 `X-Forwarded-For` 右侧取可信代理追加的真实客户端地址，防止请求端伪造左侧地址绕过限流；未开启反代信任时使用连接地址，兜底 `unknown`。

评论地区规则使用反代注入的地理请求头。设置 `TRUST_PROXY=true` 前，应由反代清除上游提供的地理头并写入可信值。浏览器语言不参与地区判断。

---

## 4. REST API `/api/v1`

### 4.1 通用机制

- **鉴权**：所有端点须 Bearer Token（见 §3.3）。
- **幂等**（仅创建类 `POST`）：请求头 `Idempotency-Key`（须匹配 `^[A-Za-z0-9_-]{8,128}$`）。
  - 摘要 `digest = sha256("<method> <pathname>\n" + stableStringify(body))`。
  - 同键同摘要 → 重放已保存结果，响应带 `Idempotent-Replayed: true`。
  - 同键异摘要 → `409 conflict`。
  - 未提供该头则直接执行（不记录幂等）。
- **乐观锁**（`PATCH` / `DELETE`）：可选请求头 `If-Match: <etag>`；与当前 ETag 不符 → `412 precondition_failed`。
- **ETag**：值为内容文件 SHA-256 前 32 位、带双引号（如 `"a1b2..."`）。单资源 `GET` 与 `PATCH` 响应带 `ETag` 头；`POST` 创建响应**不带** `ETag` 头（仅 JSON body 内含 `etag` 字段）；`DELETE` 返回 204，无 `ETag`。

### 4.2 输出形状

**动态（Moment）** — `toMomentJson`：

```json
{
  "id": "moment_01J...",
  "url": "/moments/moment_01J...",
  "etag": "...",
  "createdAt": "2026-12-04T09:00:00+08:00",
  "updatedAt": "2026-12-04T09:00:00+08:00",
  "publishedAt": "2026-12-04T09:00:00+08:00",
  "draft": false,
  "tags": ["life"],
  "content": "正文（Markdown，含图片语法）"
}
```

**文章（Post）** — `toPostJson`：

```json
{
  "id": "post_01J...",
  "url": "/archives/my-slug.html",
  "etag": "...",
  "title": "标题",
  "slug": "my-slug",
  "aliases": [],
  "description": "摘要",
  "categories": [],
  "tags": [],
  "cover": null,
  "createdAt": "...",
  "updatedAt": "...",
  "publishedAt": "...",
  "draft": false,
  "body": "Markdown 正文"
}
```

> 注意：动态的 `content` 与文章的 `body` 字段名不同；`url` 为站内相对路径。

### 4.3 动态 Moments

#### `GET /api/v1/moments`

分页查询动态列表。

| 查询参数 | 类型 | 默认 | 约束 |
|---|---|---|---|
| `page` | number | 1 | ≥ 1 |
| `limit` | number | 20 | 1–50 |

响应 `200`：

```json
{ "items": [ /* toMomentJson */ ], "page": 1, "limit": 20, "total": 42 }
```

#### `POST /api/v1/moments`

创建动态（支持幂等）。请求体遵循 `momentCreateSchema`：

| 字段 | 类型 | 默认 | 约束 |
|---|---|---|---|
| `content` | string | `""` | ≤ 10000 字 |
| `images` | string[] | `[]` | ≤ 20 个，须为 http/https URL |
| `tags` | string[] | `[]` | ≤ 20 个，每项 trim 后 1–40 字 |
| `draft` | boolean | `false` | — |

业务校验：

- `content`（去空格后）与 `images` **至少一项非空**，否则 `422 validation_error: 动态内容或图片至少提供一项`。
- 若站点配置了 `mediaAllowedHosts`（非空），`images` 中任一域名不在白名单 → `422`。

正文合成（`composeMomentBody`）：`content` 与每张图片的 `![图片](url)` 以空行连接。

成功响应 `201` + `toMomentJson`。

#### `GET /api/v1/moments/:id`

返回单条动态 + `ETag` 头；不存在 → `404 not_found`。

#### `PATCH /api/v1/moments/:id`

部分更新，请求体仅更新显式提供的字段（字段均可选）。

- 若提供 `content` 或 `images` 任一，则按 `composeMomentBody` 重新合成正文，实际行为如下：
  - 两者都提供：正文 = 新 `content` + 新 `images`。
  - 仅提供 `content`：`images` 视为空数组，**原有图片会丢失**（正文只含新文本）。
  - 仅提供 `images`：以**当前正文**（其中已内嵌旧图片的 Markdown）为文本基础，追加新图片；旧图片保留。
- 若提供 `images` 且站点配置了 `mediaAllowedHosts`（非空），任一图片域名不在白名单 → `422`。
- 可选 `If-Match`；冲突 → `412`。

成功响应 `200` + `toMomentJson` + `ETag`。

#### `DELETE /api/v1/moments/:id`

删除动态；可选 `If-Match`。成功响应 `204`（无响应体）。

### 4.4 文章 Posts

#### `GET /api/v1/posts`

分页查询文章列表，参数与响应同 §4.3（`items` 为 `toPostJson`）。

#### `POST /api/v1/posts`

创建文章（支持幂等）。请求体遵循 `postInputSchema`：

| 字段 | 类型 | 默认 | 约束 |
|---|---|---|---|
| `title` | string | **必填** | trim 后 1–200 字 |
| `slug` | string | **必填** | 见 §8.1 |
| `description` | string | `""` | ≤ 300 字 |
| `categories` | string[] | `[]` | 可多选，每项 1–40 字 |
| `tags` | string[] | `[]` | 每项 1–40 字 |
| `cover` | string | 可选 | http/https URL |
| `pinned` | boolean | 可选 | — |
| `toc` | `auto\|show\|hide` | 可选 | — |
| `banner` | `auto\|show\|hide` | 可选 | 文章详情顶部封面 |
| `copyright` | `auto\|show\|hide` | 可选 | — |
| `seo` | object | 可选 | `{ title ≤200, description ≤300, keywords? ≤20 项, ogImage?, canonical?, noindex }` |
| `publishedAt` | string | 可选 | 带时区的发表时间，未来时间用于定时发布 |
| `comments` | string | 可选 | `auto`、`show`、`read-only`、`hide` |
| `template` | string | `default` | `minimal` 为单栏阅读模板 |
| `metadata` | object[] | 可选 | 每项包括唯一的 `key`（1–100 字），字符串 `value`（最多 4096 字）和可选的 `description`（最多 200 字） |
| `body` | string | `""` | ≤ 200000 字 |
| `draft` | boolean | `true` | **注意默认为草稿** |

> 注意：
> - 若提供 `cover` 或 `seo.ogImage` 且站点配置了 `mediaAllowedHosts`（非空），图片域名不在白名单 → `422`。
> - 创建和更新文章均可提交带时区的 `publishedAt`。公开发布时，缺少既有时间且未指定日期的文章使用当前时间。已有导入发布日期的草稿优先使用原日期。将 `draft` 设为 `false` 并指定未来时间会进入定时发布。

成功响应 `201` + `toPostJson`。

#### `GET /api/v1/posts/:id`

返回单篇文章 + `ETag`；不存在 → `404`。

#### `PATCH /api/v1/posts/:id`

SEO 对象按子字段合并，`seo: null` 清除整组 SEO 覆盖。`cover: ""` 清除封面，`metadata: []` 清除自定义元数据，`template: default` 恢复跟随当前主题。分类、标签和元数据数组整体替换。

部分更新，请求体仅更新显式提供的字段；可选 `If-Match`。成功 `200` + `toPostJson` + `ETag`。

#### `DELETE /api/v1/posts/:id`

删除文章；可选 `If-Match`。成功 `204`。

### 4.5 媒体上传 Media

#### `POST /api/v1/media/upload`

上传图片到已配置的图床（EasyImage 2.0），返回可直接插入内容的图片 URL。

- 鉴权：同 §3.3（Bearer Token + 每 Token 限流）。
- 前置条件：须先在 `/admin/settings`（附件设置）配置图床——`provider` 为 `easyimage`、Token 非空、`endpoint` 为公网 HTTPS 地址，且契约字段 `fileField` / `tokenField` / `responsePath` 合法（`fileField` 与 `tokenField` 不得相同）。未配置 → `503 unavailable`。
- 请求：`multipart/form-data`，图片字段名固定为 **`image`**；其他 Content-Type → `400 bad_request`。
- 大小：单图 ≤ `site.media.maxFileSizeMB`（默认 10 MB），超限 `413 payload_too_large`。
- 类型：按文件头魔数识别，仅支持 **PNG / JPEG / GIF / WebP**，否则 `415 unsupported_media_type`。
- SSRF 防护：
  - `endpoint` 须为公网 HTTPS 域名、默认端口、无用户名/密码/片段；违反 → `502 upstream_error`。
  - 对 `endpoint` 域名做 DNS 解析，若指向私有或保留地址段（回环、内网、链路本地等）→ `422 validation_error`。
- 上游交互：以 multipart 表单（Token 字段 + 文件字段）POST 到 `endpoint`，超时 12 秒；上游非 2xx、响应非 JSON、响应超过 64 KB、或按 `responsePath` 取不到可用 URL → `502 upstream_error`。取回的 URL 须为 http/https 且（若配置了 `mediaAllowedHosts`）域名在白名单内。
- 成功响应 `201`：

```json
{ "url": "https://img.example.com/2026/12/abc.png" }
```

- 错误响应遵循 §2.2 统一结构；非 `MediaUploadError` 的异常（如连接失败）一律映射为 `502 upstream_error`。

### 4.6 站点设置

#### 管理配置

`GET /api/v1/config` 和 `PATCH /api/v1/config` 都需要 `manage` 权限。前者返回解析后的站点字段和完整配置的 ETag，省略内部初始化标志、CSS 历史、百度推送令牌、Bing API 密钥和 IndexNow 密钥。后者要求 `If-Match`，缺失或过期返回 412。请求为非空 JSON 对象，最多 1 MiB，返回值使用同样的脱敏规则。`PATCH /api/v1/config?dryRun=1` 预演合并和字段校验，不进入写入流程；写入时还会检查页面路径冲突。

对象递归合并，数组整组替换。仅允许站点模型定义的字段，禁止修改 `welcomeOnInstall` 和 `themeCssHistory`。使用 `null` 可清除 `themePackage`、`friendLinks.profile` 或 `noticeDraft`。切换源码主题会清除原主题包。修改 `modules.comments` 或 `comment.enabled` 会同步另一项。主题参数需符合已安装主题的声明。运行凭证及账号设置不在该接口范围内。

```json
{"themeOptions":{"aria":{"aside":{"recentCommentFriendStyle":"corner"}}}}
```

#### 常用设置

`GET /api/v1/site` 返回 `title`、`slogan`、`description`、`url`、`timezone`、`theme`、当前主题包 ID `themePackage`、全站收录开关 `allowIndexing`、`seo`（`keywords`、`llmsTxtEnabled`、`defaultDescription`、百度/IndexNow 推送开关与配置状态、Bing 站长配置状态）、`comment.hideOwnerInRecent`、`post.showShare` 以及 `permalinks`（`legacySlugRedirect` 与 `redirects` 自定义 301 规则数组），并附 `ETag`。两个方法均要求 Bearer Token。

`PATCH /api/v1/site` 使用 `manage` 权限部分更新设置。`allowIndexing` 接受布尔值，`seo`、`comment`、`post` 与 `permalinks` 均按提交的子字段合并；`permalinks.redirects` 接受最多 200 条 `{ from, to }` 精确匹配 301 规则（自动去除 `from` 尾斜杠，拒绝重复 `from`、自循环及拦截 `/`、`/admin*`、`/api*`、`/healthz*`）。`theme` 接受当前构建包含的主题 ID，`themePackage` 通过后台主题库维护。可提交 `If-Match`，过期版本返回 `412`。未知字段返回 `422`。

重定向旧路径内部不能含空格。站内路径忽略尾斜杠后不能指向自身，即使目标附带查询参数或片段也会被拒绝。例如 `/old -> /old/` 无效，`/old/ -> /new` 有效。

### 4.7 调用示例

```bash
# 创建动态（幂等）
curl -X POST https://example.com/api/v1/moments \
  -H "Authorization: Bearer $MELOS_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 6f1c2a9b-3d4e-4f5a-9b8c-7d6e5f4a3b2c" \
  -d '{"content":"今天天气不错","tags":["life"]}'

# 更新文章并发布（未显式传 publishedAt 且 draft:false 时自动置为当前时间；也可传入未来时间定时发布）
curl -X PATCH https://example.com/api/v1/posts/post_01J... \
  -H "Authorization: Bearer $MELOS_API_TOKEN" \
  -H "Content-Type: application/json" \
  -H "If-Match: \"abc123\"" \
  -d '{"draft":false}'

# 上传图片（需先在后台配置图床）
curl -X POST https://example.com/api/v1/media/upload \
  -H "Authorization: Bearer $MELOS_API_TOKEN" \
  -F "image=@./photo.png"
```

### 4.8 历史访问量导入

`POST /api/v1/analytics/import` 需启用统计模块并持有 `manage` 权限。JSON 请求体上限为 8 MiB，字段包括 `from`、`through`、`timezone`、`lifetimeVisits`、按日期保存的 `days` 和按文章 ID 保存的 `postBaseViews`。添加 `?dryRun=1` 查询合并结果而不写入。写入以最新的站点计数为基数，将历史增量和去重记录一次保存。重叠区间的写入返回 `409 conflict`，相同备份重试返回 `duplicate: true` 和 `increment: 0`。 [CLI 用法](CLI.md#导入历史访问量)

### 4.9 站点访问日志与策略命中明细

`GET /api/v1/analytics/logs` 需启用访问统计并持有 `manage` 权限。通过 `from`、`to` 指定含首尾的 UTC 日期范围，`path` 为路径前缀，`status` 为 HTTP 状态，`minMs` 为最低服务端耗时，`kind` 接受 `visitor`、`crawler` 或 `tool`，并支持 `policy`、`policyRule` 与 `ip` 精确过滤。默认返回 `{ items, total, page, limit }`（含 `ip`、`region`、`userAgent`、`referer`、`policyRule`、`policyPath` 等诊断字段，传入 `redact=1` 可返回脱敏视图），`page` 默认 1，`limit` 默认 25、最大 100。添加 `format=ndjson` 导出脱敏后的匹配记录。 [CLI 用法](CLI.md#查询站点访问日志)

`GET /api/v1/traffic-policy/hits` 需持有 `manage` 权限，按站点时区查询访问策略与爬虫规则的命中统计及明细（自动限定 `/traffic/` 策略事件），支持 `from`、`to`、`policy`、`policyRule`、`ip`、`status`、`kind`、`page` 与 `limit`。返回 `{ timezone, counts, rules, byRule, items, total, page, limit }`，其中 `items` 包含完整诊断字段。

两接口及导出均排除路径查询串、请求体与鉴权凭证；`sync pull` 离线同步与后台导出仍保持脱敏。

---

### 4.10 公告与运营报表

`GET /api/v1/announcement` 返回 `theme`、`published`、`draft` 及 ETag。使用 `manage` 凭证与 `If-Match` 调用 PATCH，动作包括 `save`（附 `text`）、`publish`、`withdraw`、`delete`。公开公告与后台主题设置共用主题配置中的正文。 [CLI 用法](CLI.md#公告与运营报表)

`GET /api/v1/analytics/report` 需启用统计模块及 `read` 权限。筛选字段为 `from`、`to`、`path`、`source`、`device` 和 `event`。用 `groupBy` 选择 `date`、`path`、`source`、`device` 或 `event`。响应包含 `items`、`page`、`limit`、分组数 `total`、事件合计 `count`、有新维度数据的天数 `measuredDays` 和容量溢出计数 `dropped`。`download=1` 可下载当前页 JSON。

---

## 5. 公开数据端点

### `GET /healthz`

健康检查。响应 `200`：`{ "status": "ok" }`（`Cache-Control: no-store`）。不暴露任何配置、路径或凭证。

### `POST /comments/submit`

前台提交、撤回、删除或喜欢评论及留言。接收 UTF-8 的 `application/x-www-form-urlencoded` 表单，响应使用 `Cache-Control: no-store`。

- `Content-Type` 须为 `application/x-www-form-urlencoded`，否则 `415`。
- 表单字段：

| 字段 | 说明 |
|---|---|
| `target` | 评论目标：`guestbook` 或 `<post\|page\|moment>_<ULID>` |
| `author` | 昵称，1–60 字，不含控制字符 |
| `body` | 评论内容，1–2000 字 |
| `website` | 访客蜜罐字段，非空时返回 `comment=pending`，不保存评论 |
| `email` | 可选；用于回复通知（`comment.notifyReply`） |
| `authorUrl` | 可选作者网址，支持 HTTP/HTTPS |
| `parent` | 可选被回复的评论 ID |
| `cp` | 可选评论列表页码，大于 1 的有效整数会保留在跳转地址中 |

- 评论模块关闭或目标不可评论时返回 `404`。命中 `comment.blockedRegions` 的提交返回 `403`。全局开启 `comment.requireAudit` 或命中 `comment.auditRegions` 的访客评论进入 `pending`。其余有效评论与登录博主发表的有效评论进入 `approved`。
- 作者撤回或删除时，提交 `operation=delete`、原评论的 `target` 和 `id`，以及页面为该评论生成的 `csrf`。服务端同时验证 CSRF 和作者归属。校验失败返回 `403`，评论不存在或确认为其他作者时返回 `404`。
- 喜欢公开评论时，提交 `operation=like`、`target`、`id`、`liked`（`1` 为喜欢，`0` 为取消）及页面生成的 `csrf`。成功返回 JSON `{ liked, count }`。同一浏览器重复提交同一状态只计一次。
- 表单处理结果通过 `303` 重定向到 `{目标 href}?comment=<result>#comments`。公开发表成功时，锚点使用新评论 ID。可能的结果为 `invalid`、`pending`、`approved`、`limited`、`deleted` 与 `unavailable`。浏览器脚本在后台跟随重定向并刷新评论区域，保持原页面位置。
- 表单上限 `24 KB`，超限返回 `413`，无法读取或 UTF-8 无效时返回 `400`。不支持的表单类型返回 `415`。

访客归属通过 `HttpOnly`、`SameSite=Lax` 的 Cookie 验证。评论元数据只保存按评论生成的归属校验值。公开列表仅向同一作者显示待审评论及操作入口。

### `GET /rss.xml`

RSS 2.0 订阅源。

- `modules.rss` 关闭 → `404`。
- 条目数上限 `site.post.rssCount`（默认 20）。
- 仅包含已发布内容（排除草稿与未发布，`repo.published`）；**`seo.noindex: true` 的内容仍会出现在 RSS 中**（`discoverable` 未传 `omitNoindex`，仅 Sitemap 排除 `noindex`）。
- `Content-Type: application/rss+xml`，`Cache-Control: no-cache`。

### `GET /sitemap.xml`

站点地图。

- `modules.seo` 关闭 → `404`。
- 仅当 `allowIndexing` 为真时输出条目（首页 + 可发现内容，排除 `noindex`）；否则输出空 `<urlset>`。
- `Content-Type: application/xml`，`Cache-Control: no-cache`。

### `GET /robots.txt`

- `allowIndexing` 为假 → `User-agent: *` / `Disallow: /`。
- 否则输出 `Allow: /`、`Disallow: /admin`、`Disallow: /api`，追加 `seo.robotsTxt` 自定义内容；`modules.seo` 开启时追加 `Sitemap:` 行。
- `Content-Type: text/plain`。

### `GET /theme.css`

输出当前主题的合并 CSS。

- 查询参数：`layout`（预览主题 id，`aria|ink|minimal`）、`pack`（主题包 id）。
- 基础 CSS 来自当前主题；若带 `pack` 则追加已安装主题包的 CSS。
- `Content-Type: text/css`，`Cache-Control: no-cache`。

### `GET /branding/:name`

输出站长上传的品牌图片（日/夜间 Logo、Favicon）。

- 仅允许白名单文件名；静态光栅图与经 AST 清洗的 SVG 返回 `Cache-Control: public, max-age=31536000, immutable`，SVG 额外附带 `sandbox` CSP。

### `GET /api/posts.json`

公开文章流分页与排序接口（供首页与 `/posts` 豆腐块列表切换 Tab 与「查看更多」使用）。

- 需 `modules.posts` 开启，否则 `404`。
- 查询参数：`sort ∈ {latest, hot, updated, liked}`（关闭 `modules.analytics` 时 `hot`/`liked` 自动降级为 `latest`）、`page`（≥1）、`size`（1–50）、可选 `tag`、`category`。
- 越界页码返回空 `items: []` 与 `hasMore: false`。

### `POST /api/likes`

公开文章点赞接口（严格一人一赞，按访客 IP 加盐哈希去重）。

- 需 `modules.posts` 与 `modules.analytics` 同时开启，否则 `404`；校验同源（`Sec-Fetch-Site` / `Origin`），请求体上限 `1 KB`，受 `likeLimiter` 限流。
- 请求体：`{ "id": "post_<ULID>" }`；响应 `{ "count": number, "added": boolean }`。

### `POST /api/track`

前台埋点事件上报接口（支持阅读完成、代码复制、搜索、分享、点赞、外链点击等白名单事件）。

- 需 `modules.analytics` 开启且未发送 `DNT: 1`，受 `trackLimiter` 限流；校验同源与 `path` 属于站点真实公开路由，忽略非法或不存在路径。
- 请求体上限 `1024` 字节，成功返回 `204`。

### `POST /api/presence`

前台实时在线人数心跳与查询接口（5 分钟滑动窗口，按访客 IP 去重）。

- 需 `modules.analytics` 开启；受 `presenceLimiter` 限流，返回 `{ "online": number }`。
- 请求体可省略，或提交 `{ "referrer": "https://example.com" }`，上限 1024 字节。服务端只保留来路域名。DNT 请求与可识别的爬虫或工具仅查询计数。

### `GET /browse/search.json`

站内快捷搜索（Cmd/Ctrl+K）索引端点。

- 需 `modules.search` 开启，否则 `404`；仅返回已公开内容（严格排除草稿、回收站与未来定时发布内容）。

### `GET /theme-assets/:id/:version/:file`

输出主题包静态资源（图片 / woff2）。

- `:file` 须匹配资源名规则（见 §8.7 `themeAssetName`），否则 `404`。
- `:version` 须匹配已安装主题包的当前版本或保留的上一版（`themePackages.version` 校验）；资源缺失或主题包无效 → `404`。
- `Cache-Control: no-cache`。

---

## 6. 公开页面路由

| 路由 | 方法 | 说明 |
|---|---|---|
| `/` | GET | 首页。支持 `sort=latest\|hot\|updated\|liked\|commented`，热度与点赞排序依赖统计模块，评论排序依赖评论模块。仅在数字分页模式读取 `page`，每页大小由 `home.postsPerPage` 设置（默认 8） |
| `/posts` | GET | 文章列表；查询参数 `tag`、`category`、`page`；分页大小 `site.post.listPageSize`（默认 12） |
| `/archives/:slug.html` | GET | 默认文章详情路径；当前格式下的历史别名返回 `301`；草稿或未发布 → `404` |
| `/journals.html` | GET | 默认动态时间线路径 |
| `/moments/:id` | GET | 动态详情 |
| `/comments/guestbook` | GET | 留言板页面 |
| `/archives.html`、`/categories.html`、`/tags.html`、`/links.html`、`/photos.html` | GET | 默认浏览分区路径。分类和标签可通过 `/categories/:slug.html` 或 `/tags/:term.html` 查看详情 |
| `/browse/search` | GET | 搜索，支持 `q`（≤100 字）与 `p`（页码，每页 20） |
| `/:slug.html` | GET | 默认独立页面路径；当前格式下的历史别名返回 `301`；草稿或未发布 → `404` |
| `/404` | GET | 未找到页面（内部重写目标） |

> 实际固定链接以博客设置为准，切换格式后原格式返回 `404`。文章与页面 API 输出的 `url` 使用当前固定链接。关闭模块后，对应的公开路径返回 `404`。

> 页面可见性规则：内容须 `draft === false` 且 已到达 `publishedAt` 且未移入回收站才对外可见；`seo.noindex` 仅影响搜索引擎索引标记，不影响页面可访问性。

---

## 7. 后台 `/admin` 接口

### 7.1 门禁与流程

见 §1 第 3 步。下表中的 `/admin` 为内部路径标签，安装后访问时需换成安装完成页显示的随机入口。安装向导仅在初次配置时使用固定的 `/admin/setup`。

### 7.2 写操作约定

- 所有后台写操作为 `POST`，目标为同一页面路径。
- 必须携带 `csrf` 隐藏字段（见 §3.2）。
- 通过隐藏字段 `action`（个别页面用 `intent`）区分具体操作。
- 例外：JSON 端点 `/admin/media-upload` 与 `/admin/import-preview` 通过请求头 `x-melos-csrf`（值同会话 csrf 令牌）校验，CSRF 失败返回 `403`；其错误响应体为 `{ "error": "..." }`，**不是** `/api/v1` 的统一错误结构。

### 7.3 后台路由与操作一览

| 路由 | 方法 | 用途 | 操作字段 |
|---|---|---|---|
| `/admin/setup` | GET/POST | 首次安装向导（站点标题、管理员账号、索引开关） | — |
| `/admin/login` | GET/POST | 登录（限流：失败锁定） | — |
| `/admin/logout` | POST | 退出登录 | — |
| `/admin` | GET | 概览仪表盘 | — |
| `/admin/content` | GET/POST | 内容列表（`?type=post\|moment\|page`） | `action`: `trash` / `restore` / `delete`（删除须 `confirmDelete=on`） |
| `/admin/edit` | GET/POST | 新建或编辑内容（`?type=post&id=…&return=…`） | 文章从设置弹窗提交 `confirm-publish`，其余操作包括 `save`、`withdraw` 和 `trash` |
| `/admin/settings` | GET/POST | 博客设置 | `action`: `settings` / `token` / `smtp` / `attachment` |
| `/admin/theme` | GET/POST | 主题选择与主题选项 | 多表单 |
| `/admin/theme-files` | GET/POST | 主题自定义 CSS 文件 | `action`: `save` / `restore` |
| `/admin/theme-library` | GET/POST | 主题包库（校验/上传/启用/回滚/移除） | `action`: `inspect`（返回 JSON）/ `install` / `activate` / `rollback` / `remove` |
| `/admin/theme-preview` | GET/POST | 主题预览（`POST` 支持带 `csrf` 与 `css` 实时预览未保存样式） | — |
| `/admin/theme-extras` | GET/POST | Aria 主题扩展设置（轮播、精选分类等） | 表单 |
| `/admin/menus` | GET/POST | 菜单管理 | `action`: `create` / `save` / `default` / `delete` |
| `/admin/categories` | GET/POST | 分类目录管理（树形排序、同步、重命名联动文章与精选分类） | `action`: `save` / `move-up` / `move-down` / `delete` / `sync` |
| `/admin/tags` | GET/POST | 标签聚合管理（重命名/合并/删除） | `action`: `rename` / `delete` |
| `/admin/analytics` | GET | 数据统计面板（PV/UV、完读率、热力图、来源/设备/浏览器与导出入口） | — |
| `/admin/analytics.json` | GET | 数据统计 JSON 导出（查询参数 `range=7\|30\|90\|365`） | — |
| `/admin/brand-upload` | POST | 品牌图片（日/夜间 Logo、Favicon）上传（`?kind=logo\|logoDark\|favicon\|faviconDark`） | 表单 + `csrf` |
| `/admin/comments` | GET/POST | 评论审核 | `action`: `reply` / `single` / `bulk` |
| `/admin/profile` | GET/POST | 个人资料与密码 | `action`: `profile` / `password` / `begin` / `enable` / `disable` |
| `/admin/extensions` | GET/POST | 功能扩展 / 模块开关 | 表单 |
| `/admin/developer` | GET | 开发者选项（查询参数 `tab=runtime\|logs\|visits\|assets\|backup`，`logs` 页签支持 `limit`、`level`） | — |
| `/admin/import` | GET | 批量 Markdown 导入页面（前端 JS 调用 `/admin/import-preview`） | — |
| `/admin/import-preview` | POST | Markdown 导入预览 / 批量保存草稿（JSON，`x-melos-csrf` 头；查询参数 `filename`、`mode`=`batch`/`save-draft`、`id`；单文件 ≤ 1 MB） | — |
| `/admin/media-upload` | POST | 后台图床上传（JSON，`x-melos-csrf` 头；上传逻辑同 §4.5） | — |
| `/admin/content-backup` | GET | 内容备份导出（`melos-<YYYY-MM-DD>.json.gz`，gzip；生成失败 → `422`） | — |
| `/admin/logs.txt` | GET | 操作日志（纯文本；查询参数 `limit=20\|100\|200\|500`、`level=info\|warn\|error`，`all=1` 下载归档及当前日志） | — |

> 后台页面统一输出 `<meta name="robots" content="noindex, nofollow">`，且 `robots.txt` 默认 `Disallow: /admin`。

---

## 8. 数据契约（Schema）

以下契约由 `src/schema/` 定义，是所有写入入口（`/admin`、`/api/v1`、本地文件加载）共用的校验标准。

### 8.1 通用标量

| 名称 | 规则 |
|---|---|
| ID | `<type>_<26 位 Crockford Base32 ULID>`，`type ∈ {post, moment, page}` |
| 时间 `timeSchema` | ISO 8601，**必须带时区偏移** |
| slug `slugSchema` | `^[a-z0-9]+(?:-[a-z0-9]+)*$`，1–180 字 |
| 页面 slug `pageSlugSchema` | 同上，且不得命中保留路由 |
| 保留路由 `RESERVED_SLUGS` | `admin, api, posts, moments, browse, comments, healthz, setup, login, logout, theme.css, theme-assets, robots.txt, rss.xml, sitemap.xml, favicon.ico, 404, _astro, static` |
| URL `httpUrlSchema` | 仅 `http:` / `https:` |
| 颜色 `hexColorSchema` | `^#[0-9a-fA-F]{6}$` |
| 日期 `dateStringSchema` | `YYYY-MM-DD` 或空 |
| 标签 `tagSchema` | trim 后 1–40 字 |
| 三态 `triStateSchema` | `auto` / `show` / `hide` |
| SEO `seoMetaSchema` | `{ title ≤200, description ≤300, keywords? ≤20 项, ogImage?, canonical?, noindex: boolean }` |

### 8.2 发布规则

- 发布内容（`draft === false`）**必须**提供 `publishedAt`。
- 后台和本地 Markdown 可设置未来的 `publishedAt` 定时发布，文章创建和更新 API 也接受带时区的发布时间。
- `GET /api/v1/{posts,moments,pages}?status=scheduled` 返回待发布内容。CLI 对应 `post list --status scheduled`、`moment list --status scheduled` 和 `page list --status scheduled`。带时区的时间按同一绝对时刻比较，到点后内容自动进入 `published`，无需重新保存或重启。
- 撤回将 `draft` 设为 `true` 并保留已有发布时间。API 或 CLI 恢复发布时沿用已有时间，保留的时间仍在未来时继续等待。
- 关闭文章、动态或页面模块后，已认证的对应 CRUD 请求返回 `404 not_found`，CLI 显示同一错误。重新开启后原有内容仍可管理。
- 草稿的 `publishedAt` 可为空或保留历史值。

### 8.3 内容元数据

**公共基类 `baseMeta`**：`createdAt`、`updatedAt`、`publishedAt`（可空）、`draft`、`comments?`（`auto`、`show`、`read-only`、`hide`）、`trashedAt?`。

**文章 `postMetaSchema`**：基类 + `id`、`title`(1–200)、`slug`、`aliases`(≤20)、`description`(≤300)、`categories`、`tags`（每项 1–40 字）、`cover?`、`pinned`、`toc`、`banner`、`copyright`、`importedPublishedAt?`、`importDigest?`、`seo?`、`template?`、`metadata?`。

**页面 `pageMetaSchema`**：基类 + `id`、`title`(1–200)、`slug`（页面 slug）、`aliases`(≤20，页面 slug)、`description`(≤300)、`toc`、`seo?`。

**动态 `momentMetaSchema`**：基类 + `id`、`tags`(≤20)。

### 8.4 站点配置 `siteSchema`（`content/site.yml`）

顶层字段（节选关键项）：

| 字段 | 说明 |
|---|---|
| `title` | 站点标题，1–100 字 |
| `profile` | 作者资料 `{ name, avatar, bio, website, email, showEmail }` |
| `slogan` / `description` | 标语（≤200）/ 描述（≤300） |
| `logo` / `favicon` / `notice` | 站点资源与公告 |
| `url` | 站点完整地址（http/https） |
| `timezone` | IANA 时区 |
| `theme` | 已选择的布局 ID，可为内置主题或可信源码主题。缺包时前台回退 Ink，配置保留原 ID |
| `themePackage?` | 启用的主题包 id |
| `themeCssHistory` / `themeOptions` | 按主题分组的 CSS 历史与选项 |
| `menus` | 菜单配置（见 §8.5） |
| `allowIndexing` | 是否允许搜索引擎索引 |
| `modules` | 模块开关（见 §9） |
| `nav` / `links` / `photos` | 导航、友链、相册 |
| `mediaAllowedHosts` | 图片域名白名单（≤50） |
| `seo` | 站点级 SEO `{ titleTemplate, defaultDescription, keywords, defaultOgImage, twitterHandle, robotsTxt }` |
| `comment` | 评论设置，含全局审核 `requireAudit`、地区审核 `auditRegions` 和地区屏蔽 `blockedRegions` |
| `home.postsPagination` | 首页翻页方式 `load-more`（默认）或 `numbered` |
| `media` | `{ maxFileSizeMB }` |
| `appearance` / `navbar` / `home` / `aside` / `post` / `codeBlock` / `social` / `footer` | 主题相关分组配置 |
| `customCss` | 自定义 CSS（≤20000 字） |

### 8.5 菜单 `menusSchema`

```json
{
  "defaultId": "group-key | null",
  "groups": [
    {
      "id": "group-key",
      "name": "分组名（1–40）",
      "items": [
        {
          "id": "item-key",
          "parent": "item-key | null",
          "label": "菜单名（1–60）",
          "target": { "type": "group" } | { "type": "link", "value": "/path 或 https://..." } | { "type": "content", "value": "<id>" }
        }
      ]
    }
  ]
}
```

约束：**最多 20 个分组、每组最多 80 项**；分组 id / 名称唯一；`defaultId` 须指向存在的分组（无分组时须为 `null`）；菜单**最多三级**、父级必须存在、**不得循环嵌套**；`key` 规则 `^[a-zA-Z0-9_-]{1,64}$`；`href` 须为站内路径（`/` 开头、非 `//`）或 http/https 链接（≤500 字、不含空白与控制字符）。

### 8.6 评论 `commentMetaSchema`

| 字段 | 规则 |
|---|---|
| `id` | `comment_<ULID>` |
| `target` | `guestbook` 或 `<post\|page\|moment>_<ULID>` |
| `parent?` | `comment_<ULID>`（回复） |
| `role` | `visitor` / `owner` |
| `author` | 1–60 字，不含控制字符 |
| `status` | `pending` / `approved` / `spam` / `removed` |
| `ownerProof?` | 新访客评论的归属校验值，前台及管理 API 均不输出 |
| `authorDeletion?` | 作者删除标记，`private` 表示撤回待审评论，`public` 表示删除公开评论 |
| `createdAt` / `updatedAt` | 带时区 ISO 时间 |

### 8.7 主题包 `themePackageSchema`

| 字段 | 规则 |
|---|---|
| `format` | 固定 `1` |
| `id` | `^[a-z][a-z0-9-]{1,39}$`，且**不得**为 `ink` / `aria` / `minimal` |
| `name` | 1–60 字 |
| `version` | `x.y.z`（每段 ≤4 位数字） |
| `layout` | `ink` / `minimal` / `aria`（基于哪套布局） |
| `description` | ≤240 字 |
| `settings?` | 主题选项（不含 `customCss`） |
| `css` | ≤50000 字 |
| `assets` | 资源字典；文件名须匹配 `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,70}\.(png\|jpe?g\|webp\|gif\|woff2)$`；**最多 20 个**，单项 ≤2 MB，总量 ≤2.7 MB |

---

## 9. 模块开关与路由门控

### 9.1 模块清单

`MODULE_IDS`：`posts, moments, pages, comments, archives, taxonomy, search, rss, seo, links, photos, analytics`。

### 9.2 路由归属

| 模块 | 独占路由前缀 | 默认导航 |
|---|---|---|
| `posts` | `/posts` | 文章 → `/posts/` |
| `moments` | `/moments` | 动态 → `/journals.html` |
| `pages` | （动态路由 `/:slug`，不占静态前缀） | — |
| `comments` | `/comments/guestbook`、`/comments/submit` | 留言 → `/comments/guestbook` |
| `archives` | `/browse/archives` | 归档 → `/archives.html` |
| `taxonomy` | `/browse/categories`、`/browse/tags` | 分类 → `/categories.html` |
| `search` | `/browse/search` | 搜索 → `/browse/search` |
| `rss` | `/rss.xml` | — |
| `seo` | `/sitemap.xml` | — |
| `links` | `/browse/links` | 友链 → `/links.html` |
| `photos` | `/browse/photos` | 相册 → `/photos.html` |
| `analytics` | （无静态前缀） | — |

### 9.3 核心路径（不受模块开关控制）

`CORE_PATHS = ['/admin', '/api', '/healthz', '/theme.css', '/theme-assets', '/branding', '/robots.txt', '/404']`。

这些路径始终可用；模块注册表启动时校验其路由前缀不得与模块前缀冲突。

### 9.4 门控行为

- 模块关闭时，其路由直接返回 `404`（不输出内容、不注入脚本），磁盘原始文件保留。
- 单层路径 `/:slug` 归属 `pages` 模块。
- 所有模块关闭时，首页、`/404` 与 `/admin` 仍正常工作。

---

## 10. 管理范围

站点设置 API 可修改基本信息和内置主题。主题包、模块开关、图床和 SMTP 配置由后台管理。

此外，PRODUCT.md 未覆盖的已实现接口包括：评论提交 `/comments/submit`、`/rss.xml`、`/sitemap.xml`、`/robots.txt`、`/theme.css`、`/theme-assets/*`、`/healthz`、`/admin/media-upload`、`/admin/import-preview`、`/admin/content-backup` 以及全部 `/admin` 后台接口。

---

## CLI 授权与管理 API

- `POST /api/v1/cli/session` 接收 `{ tokenHash, label, scope?, browser? }`。有浏览器回调时，`browser` 提供仅限 `127.0.0.1` 的回调和随机 `state`。响应返回 10 分钟有效的设备码或浏览器请求标识。`verificationPath` 为相对于随机后台入口的 `/cli`，客户端使用安装时保存的入口拼接授权地址。
- `PUT /api/v1/cli/session` 查询当前 Bearer 的授权状态，等待时返回 202。 `DELETE /api/v1/cli/session` 撤销该凭证。
- `GET /api/v1/whoami` 返回当前账户、凭证权限、来源和到期时间。
- `/admin/cli` 提供命令行与 MCP 指引和设备授权；`/admin/tokens` 提供具名 Token 签发与凭证撤销。所有后台提交校验 CSRF。CLI 凭证和手签 Token 使用 `mlc_` 前缀，服务端只保存哈希。
- `GET/POST /api/v1/pages`、`GET/PATCH/DELETE /api/v1/pages/:id` 支持独立页面管理，复用文章的幂等与 ETag 约定。
- `GET /api/v1/taxonomy` 返回分类树及标签计数。 `GET /api/v1/analytics?range=7|30|90|365` 返回聚合统计。
- `GET /api/v1/comments` 返回分页评论，支持 `status`（默认 `pending`）、`target`、`q`、`page` 和 `limit`。传入 `id` 和 `target` 时返回单条评论及其 `ETag`。
- `POST /api/v1/comments` 接收 `{ id, target, body }`，以博主身份回复 `id` 指定的评论，要求 `If-Match` 验证被回复评论。支持 `Idempotency-Key`，成功返回 `201` 和新回复。回复待审评论时，原评论仍须审核才能公开所属讨论。
- `PATCH /api/v1/comments` 接收 `{ id, target, status?, authorUrl? }`（至少提供 `status` 或 `authorUrl`），要求 `If-Match`。支持待审、公开、垃圾和移除状态，以及更新或清空（`""`）评论作者网址 `authorUrl`。审核公开时沿用后台邮件通知。作者撤回或删除的评论无法重新审核公开或修改。以上评论接口均需要 `manage` 权限。
- 设备和个人 Token 使用 `read`、`publish`、`manage` 权限。原有文章专用凭证保持文章权限，手机发布 Token 继续按原有约定工作。

文章、动态和页面列表支持 `status=all|draft|scheduled|published`。定时内容到达发布时间后自动归入已发布。关闭对应模块时，已认证的列表、详情及写入请求均返回 404。

### 友情链接审核

友链接口需要 `manage` 权限。

- `GET /api/v1/links` 返回友链列表。支持 `status`、`page` 和 `limit`，默认查询待审核申请。状态值为 `pending`、`approved`、`abnormal`、`expired`、`rejected` 或 `all`。
- `GET /api/v1/links?id=<id>` 返回单条记录和 `ETag`。
- `PATCH /api/v1/links` 接收 `{ "id": "<id>" }`，要求 `If-Match`。默认验证互链成功后发布，检查未通过返回 `422`，记录已更新返回 `412`。
- `PATCH /api/v1/links` 带 `{ "id": "<id>", "action": "check" }` 时检查反链并返回检查记录，保留现有状态。
- `POST /api/v1/links` 启动后台反链巡检，按列表顺序检查未被拒绝的友链，返回 `202`。CLI 对应 `melos link check`，带 ID 则等待单条检查结果。
- CLI 也提供 `melos link list`、`melos link get <id>` 和 `melos link approve <id>`。
