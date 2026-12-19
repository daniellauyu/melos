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

## 读取与修改站点及主题配置

使用有 `manage` 权限的凭证。服务端和 CLI 需同时支持 `/api/v1/config`。`site get/set` 保留精简字段和原有参数，完整的站点配置使用 `config get/set`。可先查看当前配置，再单独提交需要改动的字段。

```sh
melos config get --json
cat > sidebar.yml <<'YAML'
themeOptions:
  aria:
    aside:
      recentCommentFriendStyle: corner
YAML
melos config set --settings-file sidebar.yml --dry-run --json
melos config set --settings-file sidebar.yml --json
```

友链标识可选 `badge`（双徽章）、`corner`（头像角标）、`icon`（昵称图标）、`ring`（头像描边），需启用评论友链徽章。未设置的主题项继承站点或主题默认值，查询结果中可能没有对应覆盖项。启用对应选项需包含新模板的 Aria 0.1.11 或更高版本。

```sh
printf '%s\n' '{"modules":{"rss":true},"accessLogRetentionDays":30}' | melos config set --settings-file - --dry-run
```

- 预演需要连接目标站点，返回校验并合并后的配置，不写文件。去掉 `--dry-run` 才会实际写入。
- 使用 UTF-8 YAML 或 JSON，最多 1 MiB。对象按键合并，数组整组替换。请勿将缩减后的菜单、友链或相册列表作为增量提交。修改访问策略前确保保留管理访问。
- CLI 默认先获取版本。批量编辑时，请把最初读取的 `meta.etag`（含双引号）传给 `--if-match`，以便检测编辑期间的并发修改。冲突后重新读取并核对变更。
- 不返回百度推送、Bing 或 IndexNow 的密钥。站点资料、邮件地址、评论规则和自定义代码仍可能包含私有信息，勿公开输出。账号、双重验证、SMTP、图床凭证和部署参数不属于此接口。
- 该入口更新配置数据，不代替品牌文件上传、主题安装、分类文章迁移或主题发布。公告草稿和发布流程建议继续使用 `announcement`，访问规则可使用 `security`。

## 管理站点收录、SEO 与 301 重定向

```bash
melos site get --json
melos site set --allow-indexing false --dry-run --json
melos site set --allow-indexing true
melos site set --seo-description "分享写作与软件开发的个人博客" --seo-keyword 写作 --seo-keyword 开源
melos site set --settings-file seo.yml --dry-run --json

# 推送旧链接兼容开关与自定义 301 重定向规则
melos site set --legacy-slug-redirect true --redirects-file redirects.txt --dry-run --json
melos site set --redirects-file redirects.txt
melos site set --redirect "/atom.xml -> /rss.xml" --redirect "/archives/page/5 -> /archives.html"
```

`--settings-file` 接受 YAML 或 JSON，使用 `-` 可从标准输入读取。通过 `seo.defaultDescription`、`seo.keywords` 更新站点级 SEO 字段，未提交的子字段保留；使用 `seo.keywords: []` 清空关键词，使用空字符串清空默认描述。

`--redirects-file` 读取纯文本规则（也支持 `-` 从标准输入读取），格式与后台「博客设置 → 固定链接」一致：每行一条 `旧路径 -> 目标路径`（兼容 `=>` 与 `|` 分隔符，`#` 开头为注释，自动忽略空行与旧路径尾斜杠，最多 200 条）；`--redirect` 可重复传入多条规则并与文件合并。旧路径须以单个 `/` 开头且不可拦截首页、后台或系统接口。命令行参数覆盖设置文件中的同名字段。写入使用 `manage` 权限，并自动获取当前 ETag，也可指定 `--if-match`。MCP 的 `site_get` / `site_set` 同样支持读写 `permalinks` 字段。

重定向旧路径内部不能含空格。站内路径忽略尾斜杠后不能指向自身，即使目标附带查询参数或片段也会被拒绝。例如 `/old -> /old/` 无效，`/old/ -> /new` 有效。

## 查询站点访问日志

使用具备 `manage` 权限的凭证。日期范围按 UTC 天计算且包含起止日期。路径按前缀匹配，可叠加 HTTP 状态、最低服务端耗时、流量类别（`--kind`）、策略动作（`--policy`）、规则名称（`--policy-rule`）和客户端 IP（`--ip`）过滤。每页可取 1–100 条，按新请求在前返回；`manage` 凭证默认返回完整诊断字段（`ip`、`region`、`userAgent`、`referer`、`policyRule`、`policyPath` 等），传入 `--redact` 可返回脱敏视图。

```bash
melos analytics logs --from 2026-12-01 --to 2026-12-14 --path /sitemap.xml --kind crawler --status 200 --limit 50 --json
melos analytics logs --status 404 --kind tool --limit 50 --json
melos analytics logs --policy observe --policy-rule training --ip 203.0.113.5 --json
melos analytics logs --status 404 --min-ms 100 --page 2 --redact --json
```

MCP 的 `analytics_summary` 读取统计汇总，`analytics_logs` 查询管理权限下的请求日志明细（传入 `redact: true` 可脱敏），`security_hits` 查询访问策略汇总与命中明细。`site_get` 与 `site_set` 读取和修改站点设置，`moment_update` 与 `moment_delete` 更新或删除动态。修改和删除须提供当前 ETag，删除还须确认 `yes: true`。站点更新和动态更新或删除均支持 `dryRun`。

## 公告与运营报表

`melos announcement get` 查询当前主题的已发布公告和待发布草稿。`announcement save "公告正文"` 保存草稿，也可用 `--file` 读取 Markdown。用 `publish` 发布草稿、`withdraw` 撤回已发布内容、`delete --yes` 清理当前公告。写入需要 `manage`，支持 `--if-match` 和 `--dry-run`。MCP 提供 `announcement_get`、`announcement_save` 与 `announcement_change`；原有 `post_update` 可传入结构化 `seo` 与 `description`，`comment_list` 复用评论管理权限。

```bash
melos analytics report --path /archives/example.html --group-by source --json
melos analytics report --event article_click --device-class mobile --group-by date --json
melos analytics compare --path /archives/example.html \
  --baseline-from 2026-12-01 --baseline-to 2026-12-07 \
  --from 2026-12-08 --to 2026-12-14 --json
```

MCP `analytics_report` 支持同一组筛选和分页。日期按站点时区，页面路径用规范地址，不带查询参数。设备分组独立标记识别到的搜索爬虫，来源仅保留主机名或直接访问、站内跳转分类。统计维度保留最近约 90 天，且只能覆盖功能启用后的数据。每个统计日最多记录 1,200 个唯一组合，超过容量的次数单独报告。对比要求两个区间等长、不重叠，也会报告各区间有维度数据的天数。

## 导入历史访问量

从备份中指定 `analytics` 目录。CLI 读取其中的 `totals.json`（累计访问）、`views.json`（分日访问及路径计数）和可选的 `post-views.json`（按文章 ID 保存的永久阅读基数）。只有分日备份时，累计增量按分日访问量之和计算。命令需要目标站的 `manage` 权限。

```bash
melos analytics import ./backup/state/analytics \
  --from 2026-12-01 --through 2026-12-12 --timezone Asia/Shanghai \
  --server https://blog.example.com --dry-run --json

melos analytics import ./backup/state/analytics \
  --from 2026-12-01 --through 2026-12-12 --timezone Asia/Shanghai \
  --server https://blog.example.com --yes --json
```

- 起止日期包含两端，须覆盖累计备份的实际来源区间，截止日期须早于目标站今天。备份与目标站使用同一时区。
- 预演显示生产当前值 `current`、可新增量 `increment`、合并总数 `total`、页脚手填基数 `footerOffset` 及重叠日期和导入区间。提交时重新读取最新生产计数。已成功提交的同一份备份再次导入时增量为零。
- 相同日期的聚合计数无法识别单次访问是否重复。区间与目标站已有分日计数或已导入批次重叠时，提交返回冲突。若生产手填访问基数或文章永久基数已经包含这份历史备份，也要先核对来源和覆盖范围。
- `totals.json` 的累计值已含其中的分日访问，分日计数仍用于趋势和页面明细。文章阅读量使用按文章 ID 保存的永久基数与可匹配的分日路径计数。CLI 只上传这三类统计数据。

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
| 更新作者网址 | `melos comment update COMMENT_ID --target POST_ID --author-url https://example.com/` |
| 移除 | `melos comment delete COMMENT_ID --target POST_ID --yes` |
| 批量审核 | `melos comment bulk ID1 ID2 --target POST_ID --status approved` |

单条回复和审核默认读取当前 ETag，也可指定 `--if-match` 使用之前查看的版本。批量命令每次处理同一目标下最多 20 条评论，逐条报告结果。批量移除时需加 `--yes`。

## 管理访问策略

`melos security get --json` 查看当前规则。`melos security set` 接收 YAML 或 JSON 的局部补丁，省略的字段沿用当前设置。写入使用 `manage` 权限和 ETag。

```yaml
public:
  mode: observe
  perMinute: 120
crawlers:
  enabled: true
  categories:
    training: block
    scripts: limit
    signals: observe
```

```bash
melos security set --settings-file traffic.yml --dry-run --json
melos security set --settings-file traffic.yml
```

`melos security block`、`unblock`、`allow` 和 `unallow` 支持单个 IPv4、IPv6 地址和 CIDR 网段。`melos security hits` 按站点时区查询访问策略与爬虫规则的汇总计数（`counts`、`byRule`）和完整命中明细（含 IP、User-Agent、命中规则与真实路径）：

```bash
melos security hits --from 2026-12-15 --to 2026-12-16 --limit 50 --json
melos security hits --policy observe --policy-rule scripts --json
```

## 一键从远程同步到本地备份

使用具备 `manage` 权限的凭证，可将远程生产站点的全部内容、完整站点/主题配置（`site.yml`）、评论、品牌上传图，以及访问量、点赞、埋点维度统计、友链访问与脱敏访问日志一键拉取到本地目录或单文件归档：

```bash
# 同步到本地目录（自动写入 <dir>/content 与 <dir>/state，保留本地登录凭证不覆盖）
melos sync pull --to ./data/dev-3001 --yes

# 仅预演并查看同步文件清单与大小（不写磁盘）
melos sync pull --to ./data/dev-3001 --dry-run --json

# 保存为单文件冷备归档，或跳过访问日志
melos sync pull --archive ./backups/prod-2026-12-14.json.gz --no-logs
```

安全边界：服务端 `GET /api/v1/sync/export` 强制校验 `manage` 权限，仅打包白名单内的内容与非敏感运行态数据，严格排除管理员密码哈希、会话密钥、API Token 与图床/SMTP 密钥（`state.json`、`secrets.json`、`idempotency.json`、`journal.json`）。本地已有站点凭据在同步时原样保留。

## Agent 接入

- **MCP**：运行 `melos mcp config codex`、`melos mcp config cursor` 或 `melos mcp config claude`，将输出放入客户端配置。可加 `--profile work` 固定目标。MCP 用 stdio，提供文章、页面、动态、分类标签、评论、公告、站点设置及统计/访问日志工具。云端 Agent 使用独立的发布范围 Token。
- **Shell Agent**：调用 `melos ... --json` 或设置 `MELOS_FORMAT=json`。用 `melos skill` 打印 [发文 Skill](../cli/skills/melos-publishing/SKILL.md)。
- **退出码**：0 成功，1 网络或本地配置错误，2 参数或校验错误，3 授权失败，4 找不到，5 幂等或并发冲突，6 被限流。
