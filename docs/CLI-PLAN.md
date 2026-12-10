# Melos CLI 与 AI Agent 接入规划

> 状态：**浏览器授权、内容与站点命令、管理 Token 和 stdio MCP 已实现** · 归属里程碑：**M6**
> 目标：基于 Melos `/api/v1/*` REST API 构建一套轻量、人类与 AI Agent 双友好的命令行工具 `melos`，支持在终端完成博客写作、发布、图床上传、站点管理与统计查询，并让任何 AI（CLI Agent、Function Calling、MCP 客户端）都能安全、稳定、零改造地接入。

已交付的命令、授权方式与评论审核接口见 [Melos CLI 使用指南](./CLI.md) 和 [API 文档](./API.md)。下文的阶段表保留设计时的拆分，部署和使用以这两份文档为准。

---

## 1. 设计目标与原则

- **完全基于 `/api/v1/*` API 驱动**：CLI 只作为远程 HTTP 客户端调用 Melos 服务，不直接读写服务器磁盘文件，与单服务架构、Schema 校验、幂等保护和权限边界完全一致。
- **人机双友好（Human & AI Agent First）**：
  - 面向人类：命令直观、支持本地 `.md` 文件直发与管道输入、清晰终端表格/摘要输出。
  - 面向 AI：支持 `--json` 稳定结构化输出、语义化退出码、完全非交互模式、自描述 Schema、内置幂等与乐观锁保护，避免 Agent 重试或误操作破坏线上内容。
- **零侵入与安全边界**：
  - 凭证（Bearer Token）仅保存于本机用户配置目录（如 `~/.config/melos/config.json`，权限 `0600`）或环境变量，绝不进入仓库、日志或标准输出。
  - 支持多站点 Profile（如 `prod` / `local`）、默认草稿保护与 `--dry-run` 预演。

---

## 2. `/api/v1` 接口依赖与待补齐清单

### 2.1 已就绪接口（可直接支撑 CLI Phase 1）

| 接口 | 用途 |
|---|---|
| `GET /healthz` | 服务健康检查 |
| `GET / POST /api/v1/posts` | 文章分页查询、创建 |
| `GET / PATCH / DELETE /api/v1/posts/:id` | 文章详情、更新、删除（支持 `ETag` / `If-Match`） |
| `GET / POST /api/v1/moments` | 动态分页查询、创建 |
| `GET / PATCH / DELETE /api/v1/moments/:id` | 动态详情、更新、删除 |
| `GET / PATCH /api/v1/site` | 站点基础信息读取与部分更新、切换主题 |
| `POST /api/v1/media/upload` | 复用已配置图床上传图片并返回 URL |

### 2.2 进入 M6 Phase 2 时按需补齐的 `/api/v1` 接口

| 规划接口 | 用途 | 备注 |
|---|---|---|
| `GET / POST /api/v1/pages`、`GET / PATCH / DELETE /api/v1/pages/:id` | 独立页面 CRUD | 复用现有 `page` Schema 与存储层 |
| `GET /api/v1/taxonomy` | 读取站点已有分类目录与标签计数 | 便于 AI 发文前复用已有分类/标签，减少脏标签 |
| `GET /api/v1/analytics?range=7\|30\|90\|365` | 读取汇总统计（在线人数、PV/UV、热门文章、埋点热词） | 复用 `buildAnalyticsSummary`，关闭 `analytics` 模块时返回 `404` |
| `GET /api/v1/comments`、`PATCH / DELETE /api/v1/comments/:id` | 评论列表查询与审核（通过 / 隐藏 / 删除） | 关闭 `comments` 模块时返回 `404` |
| `GET /api/v1/capabilities`（可选） | 返回当前启用模块、已安装主题列表与站点时区 | 方便 CLI 与 AI 在操作前感知站点能力 |

---

## 3. 认证与多站点 Profile 管理

- **配置路径**：`~/.config/melos/config.json`（POSIX 权限 `0600`），支持多个命名站点 Profile（例如 `default`、`prod`、`staging`）。
- **凭证解析优先级**：
  1. 命令行参数：`--url <baseUrl>`、`--token <apiToken>`
  2. 环境变量：`MELOS_URL`、`MELOS_TOKEN`、`MELOS_PROFILE`
  3. 本机配置文件中当前激活的 Profile
- **安全约束**：
  - 禁止在 `--verbose` 日志、错误信息或 `--json` 输出中打印原始 Token（统一脱敏为 `melos_****`）。
  - 所有写操作默认要求 HTTPS（`localhost` / `127.0.0.1` 除外，或显式传 `--allow-insecure-http`）。

```bash
melos auth login --url https://blog.example.com --name prod   # 交互或通过 stdin/env 写入 Token 并校验
melos auth status                                             # 校验当前连通性与站点状态（脱敏展示）
melos auth use prod                                           # 切换默认 Profile
melos auth logout prod                                        # 删除本地凭证
```

---

## 4. 命令体系规划

所有命令均支持全局参数：`--profile <name>`、`--json`、`--quiet`、`--dry-run`（写操作）、`--yes`（跳过确认）、`--timeout <ms>`。

### 4.1 站点状态与配置
```bash
melos status                                                  # 健康检查 + 站点标题、主题、内容数概览
melos site get                                                # 查看站点基础信息与当前主题
melos site set --title "慧行说" --slogan "生活如诗，文字如歌。"
melos site theme aria                                          # 一键热切换主题
```

### 4.2 文章管理（Posts）
```bash
melos post list [--status published|draft|all] [--tag <tag>] [--limit 20] [--cursor <c>]
melos post get <id|slug> [--raw]                              # 查看元数据或完整 Markdown（含 Frontmatter）
melos post create --title "标题" --file ./article.md [--slug my-post] [--category 技术] [--tag Astro] [--draft] [--published-at <ISO8601>]
cat ./article.md | melos post create --file -                 # 支持从 stdin 直接读取含 Frontmatter 的 Markdown
melos post update <id> [--title ...] [--file ./article.md] [--if-match <etag>]
melos post publish <id>                                       # 草稿转发布
melos post unpublish <id>                                     # 撤回为草稿
melos post delete <id> --yes [--if-match <etag>]
melos post pull <id|slug> -o ./article.md                     # （Phase 3）拉取远端文章到本地编辑
melos post push ./article.md                                  # （Phase 3）按 Frontmatter ID + ETag 回推更新
```

### 4.3 动态管理（Moments）
```bash
melos moment list [--limit 20] [--cursor <c>]
melos moment get <id>
melos moment create "今天散步拍到晚霞。" [--tag 生活] [--image https://... | ./local.jpg] [--draft]
# 若 --image 传入本地文件路径，CLI 自动先调用 /api/v1/media/upload 上传再附加返回 URL
melos moment update <id> "修订后的内容" [--if-match <etag>]
melos moment delete <id> --yes [--if-match <etag>]
```

### 4.4 图床、页面、分类标签、统计与评论
```bash
melos media upload ./photo.png [--format url|markdown]        # 上传本地图片并返回 URL 或 ![]()
melos page list | get | create | update | delete              # （Phase 2）独立页面管理
melos taxonomy list                                           # （Phase 2）查看现有分类与标签
melos analytics summary [--range 7|30|90|365]                 # （Phase 2）查看流量、在线人数、埋点与热词
melos comment list [--status pending|approved|hidden]         # （Phase 2）评论审核列表
melos comment approve <id> | hide <id> | delete <id> --yes
```

---

## 5. AI Agent 通用接入设计

为了让 Claude Code、Codex、OpenClaw、Cursor、Gemini CLI 以及任意自研 Agent 都能开箱即用且不翻车，CLI 原生内置以下契约：

1. **统一结构化输出（`--json`）**：
   - 成功：`{ "ok": true, "data": { ... }, "meta": { "etag": "...", "requestId": "..." } }`
   - 失败：`{ "ok": false, "error": { "code": "precondition_failed", "message": "...", "requestId": "..." } }`
   - 当检测到非交互 stdout（如被 Agent 工具捕获）时，提供环境变量 `MELOS_FORMAT=json` 一键全局锁定 JSON 输出。
2. **确定性退出码（Exit Codes）**：
   - `0`：成功
   - `1`：网络错误 / 未知异常 / 服务端 5xx
   - `2`：CLI 参数错误或 Schema 校验失败（400 / 422）
   - `3`：鉴权失败（401）
   - `4`：资源不存在或模块已关闭（404）
   - `5`：幂等冲突或乐观锁 ETag 冲突（409 / 412）
   - `6`：触发接口限流（429）
3. **防重复与防误操作护栏**：
   - **自动幂等键**：`create` 命令支持 `--idempotency-key <key>`；AI 重试同一键时服务端安全返回原对象，绝不产生重复文章/动态。
   - **乐观锁并发控制**：`update` / `delete` 支持 `--if-match <etag>`，避免 AI 覆盖博主刚在 `/admin` 修改过的正文。
   - **草稿优先模式**：Profile 可配置 `safeAgentMode: true`（或 `MELOS_DEFAULT_DRAFT=1`），强制 AI 创建内容默认存为草稿，经人工确认或显式 `--publish` 才上线。
   - **预演模式（`--dry-run`）**：校验本地 Frontmatter 与参数，打印即将发送的请求摘要，不执行远端写入。
4. **多 AI 生态适配**：
   - **CLI / Shell Agent（最通用）**：随 CLI 附带标准 **`SKILL.md`**（Agent Skill 模板），写明命令用法、安全规则（先查 taxonomy、默认草稿、带幂等键）与示例，任意支持 Skill/Shell 的 AI 放入即可接管博客发布。
   - **Function Calling / 工具注册**：提供 `melos schema [command]`，输出各子命令参数与返回值的标准 JSON Schema，方便 Dify / Coze / LangGraph / OpenAI Agents 等直接导入。
   - **MCP 原生支持（Phase 3）**：提供 `melos mcp` 子命令，以 stdio 方式启动轻量 MCP Server，直接复用同一套 API Client 将 `post_*`、`moment_*`、`media_upload`、`site_*`、`analytics_summary` 暴露为标准 MCP Tools，供 Claude Desktop、Cursor、Windsurf 等零配置接入。

---

## 6. 分阶段实施路线（M6 里程碑）

| 阶段 | 交付范围 | 验收标准 |
|---|---|---|
| **M6.1 CLI MVP** | 独立可运行 CLI（`melos`）、多站点 Profile 与安全凭证存储、`auth` / `status` / `post` / `moment` / `media upload` / `site`、本地 `.md` 直发与 stdin 管道、`--json` / `--dry-run` / 退出码 / `Idempotency-Key` / `If-Match`、内置 AI `SKILL.md` 模板、单元测试与模拟 API 集成测试 | 一条命令完成登录校验、上传图片、发布 Markdown 文章与动态、切换主题；重复执行同幂等键不重复建文；跨并发更新触发 `412` 并返回退出码 `5`；无明文 Token 泄漏 |
| **M6.2 API 扩展与全量管理** | 服务端补齐 `/api/v1/pages`、`/api/v1/taxonomy`、`/api/v1/analytics`、`/api/v1/comments`；CLI 同步增加 `page`、`taxonomy`、`analytics`、`comment` 子命令 | 关闭对应模块时 API 与 CLI 均正确返回 `404`（退出码 `4`）；可在终端查看统计报表与审核评论 |
| **M6.3 AI 生态与双向写作流** | `melos schema` JSON Schema 导出、`melos mcp`（stdio MCP Server 模式）、`melos post pull` / `push` 本地双向编辑流、npm 包发布与安装文档 | MCP 客户端可直接调用发文/查统计工具；本地拉取编辑后带 ETag 安全回推 |

---

## 7. 启动开发前待确认项

1. **发布形态**：优先作为本仓库内独立入口（`packages/cli` 或 `cli/` + 独立发布 npm 包 `melos-cli`）还是随主仓库同步发布？
2. **默认 AI 发布策略**：AI 通过 CLI 创建文章时，是否默认启用「先保存为草稿、人工确认后再发布」的保护策略？
3. **API Token 细粒度权限（可选）**：当前为单管理员全权限 API Token；后续是否需要为不同 AI Agent 签发「只读 / 仅允许写草稿 / 全权限」分权 Token？
