---
name: melos-publishing
description: 使用已授权的 Melos CLI 从 Markdown 创建草稿、发布、查询或更新 Melos 文章。适用于用户指定 Melos 站点或要求维护该站点文章时。
---

# Melos 文章发布

使用 `melos <命令> --json` 读取结构化结果。仓库内构建后也可运行 `node dist/cli/melos.mjs <命令> --json`。多站点环境使用用户指定的 `--profile`，用 `melos whoami` 确认目标。需要首次授权时，由用户在终端运行 `melos login <站点> --admin-url "$MELOS_ADMIN_URL"` 并在浏览器确认授权。环境变量的值使用用户在安装完成时保存的后台地址。凭证由 CLI 管理，读取操作结果只使用公开的站点地址、文章 ID 和 ETag。

- 创建草稿用 `melos post create ./article.md --json`。正文可改用 `--file -` 从 stdin 传入。Frontmatter 可包含 `title`、`slug`、`description`、`categories`、`tags`、`cover` 和 `seo`。
- 用户明确要求公开时，用 `post create --publish` 或 `post publish <id>`。初次写入可用 `--dry-run` 查看提交数据。网络重试复用原请求内容及同一个 `--idempotency-key`。
- 修改已有文章前，读取 `melos post get <id> --json` 并保留 `meta.etag`。更新用 `melos post update <id> --file ./article.md --if-match '"实际ETag"' --json`。遇到退出码 5，重新读取并合并当前内容。也可用 `post get <id> --raw` 导出带 ETag 的 Markdown。
- 只更新参数时用 `melos post update <id> --settings-file ./settings.yml --if-match '"实际ETag"' --json`。文件是纯 YAML。摘要用 `description`，搜索描述用 `seo.description`。SEO 按子字段合并。元数据用含 `key`、字符串 `value` 及可选 `description` 的列表，列表整体替换。
- 用 `post list --status draft|scheduled|published|all` 按状态检索文章 ID。完成写入后，报告文章标题、ID、发布状态，以及已公开文章的 URL。
