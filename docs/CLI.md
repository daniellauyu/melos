# Melos CLI

从运行中的站点「系统管理 → 命令行与 MCP」下载安装独立 CLI。也可在已安装依赖的仓库中运行 `npm run build:cli`，再用 `node dist/cli/melos.mjs --help` 查看命令。以下示例假定已将该可执行文件安装为 `melos`。设备授权需要支持对应接口的服务端。

## 登录与切换站点

将安装完成页保存的后台入口赋给 `MELOS_ADMIN_URL`，或直接传给 `--admin-url`。第一次浏览器授权后，CLI 会将该入口保存在本地 Profile 中，供后续登录和 `melos open --settings` 使用。忘记地址时可在服务器使用原 `STATE_DIR` 运行 `npm run admin:entry`，再把输出路径拼接到站点域名。

```bash
melos login https://blog.example.com --admin-url "$MELOS_ADMIN_URL" --name work
melos whoami
melos server list
melos server default work
melos logout work
```

浏览器登录后会显示这次授权的设备名称和权限。确认后浏览器回调 CLI 在 `127.0.0.1` 上临时开启的端口。经 SSH 使用或浏览器在另一台设备时，用 `melos login <站点> --admin-url "$MELOS_ADMIN_URL" --device`，到后台「命令行与 MCP」输入终端验证码。设备授权有效期 30 天。旧的 `melos auth login --url <站点>` 等命令仍可用，`--no-browser` 也会进入设备码模式。

使用 `--server`（或 `MELOS_SERVER`）显式选择站点，兼容 `--url` / `MELOS_URL`。同一站点的多个授权用 `--profile` 区分。`melos use <profile>` 和 `melos server default <profile>` 设置默认 Profile。保存的凭证只发送到与其绑定的站点。公网使用 HTTPS，本机回环允许 HTTP。凭证存于 `$XDG_CONFIG_HOME/melos/profiles/` 或 `~/.config/melos/profiles/`，可用 `MELOS_CONFIG_DIR` 覆盖配置根目录。POSIX 文件权限为 `0600`。

## 后台入口

在「系统管理 → 命令行与 MCP」查看安装、登录和客户端配置，也可以输入终端显示的设备码。

在「系统管理 → 设备与 Token」查看并撤销 CLI 设备，或创建具名个人访问 Token，选择 7、30 或 90 天有效期。Token 只在创建时显示原文，服务器仅保存哈希。给 CI、容器或云端 Agent 注入 `MELOS_SERVER`、`MELOS_TOKEN` 即可。也可以通过管道把现有令牌交给 `melos login <站点> --token-stdin`。用环境变量或手动导入的 Token 可以在后台按条撤销。

| 权限 | 能力 |
| --- | --- |
| `read` | 读取文章、动态、页面、分类标签、站点资料及统计 |
| `publish`（默认） | 读取内容，创建、更新、发布和撤回内容，上传图片 |
| `manage` | 扩展到删除内容、修改站点资料和主题、管理评论 |

升级前签出的 CLI 设备凭证继续只支持文章读写。重新登录即可使用新的授权范围。旧的手机发布 API Token 在「博客设置」继续管理，并保留原来接口的权限。

## 只更新文章设置

用 `melos post update POST_ID --settings-file settings.yml` 提交纯 YAML，也可用 `--settings-file -` 从标准输入读取。下面的文件只更新 SEO 描述，保留正文和其他设置。

```yaml
seo:
  description: "根据搜索数据调整后的文章描述"
```

同一文件可包含 `title`、`slug`、`description`、`categories`、`tags`、`cover`、`publishedAt`、`pinned`、`comments`、`template`、`toc`、`banner`、`copyright`、`seo` 和 `metadata`。文章摘要写到顶层的 `description`。发布时间需要带时区，例如 `"2027-01-15T09:00:00+08:00"`。

SEO 按传入的子字段更新，`seo: null` 清空 SEO 覆盖。分类、标签和元数据按数组整体替换。`metadata: []` 清空元数据。下面的示例保存一个有中文说明的自定义字段。

```yaml
metadata:
  - key: source
    value: "newsletter"
    description: "原始发布渠道"
```

创建文章时也可将 `--settings-file` 与 Markdown 文件一起使用。添加 `--dry-run --json` 可预览写入参数。

## 文章和其他博客命令

```bash
melos post create ./article.md
melos post publish POST_ID
melos post get POST_ID --raw > article.md
melos post update POST_ID --file article.md --json
```

新内容默认是草稿，创建时可显式加 `--publish`。支持 Markdown Frontmatter、`--file -`、`--dry-run` 和创建幂等键。更新前默认读取当前 ETag，通过 `post get --raw` 导出的 ETag 或 `--if-match` 可以保护基于旧版本的编辑。删除会移除服务器上的内容文件，须显式指定 `--yes`。

| 能力 | 示例 |
| --- | --- |
| 文章查询与撤回 | `melos post list --status draft`、`melos post unpublish POST_ID` |
| 独立页面 | `melos page create ./about.md`、`melos page update PAGE_ID --file ./about.md` |
| 动态 | `melos moment create "今天的记录" --publish`、`melos moment publish MOMENT_ID`、`melos moment unpublish MOMENT_ID` |
| 配置图床上传 | `melos media upload ./photo.png` |
| 站点资料与主题 | `melos site get`、`melos site set --title 新标题`、`melos site theme aria` |
| 分类、标签与统计 | `melos taxonomy list`、`melos analytics summary --range 30` |
| 评论审核 | `melos comment list --status pending`、`melos comment approve COMMENT_ID --target POST_ID` |
| 本机内容备份 | 在服务端仓库运行 `npm run export -- ./backup.json.gz` |
| 本机恢复到新目录 | 在服务端仓库运行 `npm run import -- ./backup.json.gz ./restored` |

备份与恢复读取本机的 `CONTENT_DIR`，运维凭证和运行态保留在独立的 `STATE_DIR`。已有的 `npm run export` / `npm run import` 入口继续可用。

动态可用 `--file -` 从管道读取正文，用 `--image <URL>` 和 `--tag <标签>` 添加图片和标签。省略 `--publish` 时保存为草稿，之后可使用 `moment publish <id>`。

## 评论管理

使用具备 `manage` 权限的登录凭证。先查看文章列表拿到 `POST_ID`，再查询该文章的评论。留言板可使用 `--target guestbook`，页面和动态则使用各自的内容 ID。

```bash
melos post list --status published
melos post list --status scheduled
melos comment list --target POST_ID --status all
melos comment list --status pending --query 关键词
melos comment get COMMENT_ID --target POST_ID
melos comment reply COMMENT_ID "感谢你的留言" --target POST_ID
```

`comment list` 默认只列待审评论，支持 `--page` 和 `--limit`。回复也可用 `--file` 读取文件或标准输入。可以直接回复待审评论，回复会随所属讨论公开，回复操作本身不会批准原评论。

| 后台操作 | CLI 命令 |
| --- | --- |
| 审核公开 | `melos comment approve COMMENT_ID --target POST_ID` |
| 退回待审 | `melos comment hide COMMENT_ID --target POST_ID` |
| 标记垃圾 | `melos comment spam COMMENT_ID --target POST_ID` |
| 移除 | `melos comment delete COMMENT_ID --target POST_ID --yes` |
| 批量审核 | `melos comment bulk ID1 ID2 --target POST_ID --status approved` |

单条回复和审核默认读取当前 ETag，也可指定 `--if-match` 使用之前查看的版本。批量命令每次处理同一目标下最多 20 条评论，逐条报告结果。批量移除时需加 `--yes`。

## Agent 接入

- **MCP**：运行 `melos mcp config codex`、`melos mcp config cursor` 或 `melos mcp config claude`，将输出放入客户端配置。可加 `--profile work` 固定目标。MCP 用 stdio，提供文章、页面、动态与分类标签工具。云端 Agent 使用独立的发布范围 Token。
- **Shell Agent**：调用 `melos ... --json` 或设置 `MELOS_FORMAT=json`。用 `melos skill` 打印 [发文 Skill](../cli/skills/melos-publishing/SKILL.md)。
- **退出码**：0 成功，1 网络或本地配置错误，2 参数或校验错误，3 授权失败，4 找不到，5 幂等或并发冲突，6 被限流。

终端登录、服务器选择、MCP 配置和后台设备与 Token 的交互参考本机 Berth 项目的 `cli/internal/login/login.go`、`cli/cmd_mcp.go` 和 `server/internal/web/templates/tokens.html`。
