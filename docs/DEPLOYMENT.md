<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../public/melos-brand/offbeat-night.svg" />
    <source media="(prefers-color-scheme: light)" srcset="../public/melos-brand/offbeat-day.svg" />
    <img alt="Melos Logo" src="../public/melos-brand/offbeat-day.svg" width="180" />
  </picture>
</p>

# Melos 生产运维、宝塔反代与迁移手册

> **首次部署推荐**：如果你只想 3 分钟跑起 Melos + Aria 博客，请直接看 [3 分钟极速部署指南（QUICKSTART.md）](./QUICKSTART.md)（1 个 12 行 `docker-compose.yml` 即可启动）。  
> 本手册面向生产环境运维：宝塔 HTTPS 反代、宇航员 503 升级页兜底、国内镜像加速升级（`GITHUB_PROXY`）、成对备份迁移、自动回滚与宝塔 Node 项目部署。

本教程采用 Docker Compose 运行 Melos，由同一台服务器上的宝塔 Nginx 负责域名和 HTTPS。也可以使用[宝塔 Node 项目](#使用宝塔-node-项目)运行同一套源码，二选一即可。Melos 使用 Markdown 和本地文件存储，部署不需要 PHP、MySQL 或 Redis。

## 1. 准备服务器和域名

- 在宝塔软件商店安装或确认 Nginx、Docker 和 Compose v2。服务器终端应能执行 `docker version`、`docker compose version`。使用当前受支持的 Docker Engine 和 Compose 版本。[宝塔软件安装](https://docs.bt.cn/user-guide/soft/install)
- 在负责同步 Aria 源码的终端准备 Node.js，版本应满足 `melos/package.json` 中的 `engines.node`。当前下限是 `22.23.4`，使用满足要求的 LTS 版本，并执行 `node -v && npm -v` 确认终端实际选中的版本。Docker 镜像内的 Node 由项目 Dockerfile 管理。[Node.js 发布与支持周期](https://nodejs.org/en/about/previous-releases)
- 将站点域名的 A 记录指向服务器公网 IPv4。使用 IPv6 时再设置正确的 AAAA 记录。域名已在同一台宝塔上使用时，先核对旧站点和对应证书，安排切换时间。
- 公网访问由 Nginx 的 80 和 443 端口提供。应用端口示例为 `127.0.0.1:3000`，留给本机 Nginx 使用。配置云安全组和主机防火墙时，按需保留 SSH 和面板管理入口。Docker 的回环绑定行为见[端口发布说明](https://docs.docker.com/engine/network/port-publishing/)。
- 下文用 `blog.example.com`、`deploy@server.example.com`、`20261213-01` 举例。换成自己的域名、SSH 登录地址和这次发布的版本标识。同一组命令里要一致。服务器命令假设当前终端有 Docker 权限和示例目录的写权限。

## 2. 上传并校验部署包

### 生成部署包与一键升级

在开发机运行 `pack` 命令，按服务器架构选择 `linux/amd64` 或 `linux/arm64`，生成预构建压缩包、`.sha256` 校验文件及对应的升级脚本。构建时可用 `--npm-registry` 指定 npm 镜像。指定 `--publish-github OWNER/REPO` 会发布到 GitHub Release。

```bash
node melos/scripts/release.mjs pack \
  --core melos --aria melos-theme-aria \
  --platform linux/amd64 \
  --output ./data/releases/melos-next \
  --npm-registry https://registry.npmmirror.com
```

手动上传升级时，将对应架构的 `.tar.gz`、`.tar.gz.sha256` 和升级脚本放在同一目录。AMD64 执行 `sh upgrade.sh`，ARM64 执行 `sh upgrade-linux-arm64.sh`。脚本会校验部署包、读取 `/etc/melos-blog/compose.env`、停服配对备份 `content` 与 `state`、导入镜像并等待健康检查，然后更新 `compose.env` 和宿主机的升级脚本。

后续发布 GitHub Release 后，在服务器直接执行一条命令即可从 GitHub Release 自动拉取对应架构部署包并完成备份与平滑升级（私有仓库阶段传入 `GITHUB_TOKEN`）：

```bash
# 直连 GitHub Releases 一键升级
sh /opt/melos/upgrade-from-github.sh

# 国内服务器可使用镜像加速前缀（仍严格校验 SHA-256，以下任选其一）
GITHUB_PROXY=https://gh-proxy.com/ sh /opt/melos/upgrade-from-github.sh
GITHUB_PROXY=https://ghfast.top/ sh /opt/melos/upgrade-from-github.sh
GITHUB_PROXY=https://ghproxy.net/ sh /opt/melos/upgrade-from-github.sh
# 或通过参数传入：
sh /opt/melos/upgrade-from-github.sh --proxy https://gh-proxy.com/
```

也可在 `/etc/melos-blog/compose.env` 中设置 `GITHUB_PROXY`。代理只用于下载镜像部署包，校验文件和升级脚本由 GitHub 直接提供。 从旧版升级且需要使用代理时，先从可信发布来源更新宿主机的 `upgrade-from-github.sh`，再启用加速。

若仅需裸部署包目录，也可直接运行 `bundle`：

```bash
node melos/scripts/release.mjs bundle --core melos --aria melos-theme-aria --platform linux/amd64 --output ./melos-bundle
tar -czf melos-bundle.tar.gz ./melos-bundle
```

上传并解压后，在准备好的服务目录执行 `sh /path/to/melos-bundle/deploy.sh load`。命令校验文件、导入镜像并等待健康检查。默认将站点挂载在当前目录的 `data/content` 和 `data/state`。已有 Compose 实例应沿用原项目名（`MELOS_PROJECT`）及原 `CONTENT_DIR`、`STATE_DIR`、`MELOS_PUBLISH` 和 `TRUST_PROXY` 参数。候选启动失败时自动恢复上一镜像，也可执行 `sh /path/to/melos-bundle/deploy.sh rollback` 手动回退。

迁移使用 `sh /path/to/melos-bundle/deploy.sh data-export /private/path/melos-data.tar.gz`。如果站点正在运行，脚本短暂停止应用，复制成对的数据后恢复原应用运行。到目标服务目录用 `data-restore /private/path/melos-data.tar.gz` 解包，要求目标默认 `data` 目录尚未存在。检查目录权限后再执行 `load`。迁移包与应用包分别保管。

检查 GitHub 新版本需要显式指定实际发布 Release 的仓库名。更新时只选择一个组件，另一个沿用 `--core` 或 `--aria` 指定的现有源码，也可以使用上一部署包内的 `source/core` 和 `source/aria`。候选构建时用 Melos 主题安装器校验 Aria 清单。

```bash
node melos/scripts/release.mjs check --core melos-bundle/source/core --aria melos-bundle/source/aria \
  --core-repo OWNER/MELOS --aria-repo OWNER/ARIA
node melos/scripts/release.mjs update --component aria --core melos-bundle/source/core --aria melos-bundle/source/aria \
  --aria-repo OWNER/ARIA --platform linux/amd64 --output ./melos-next
```

应用工具只生成候选包，执行 `load` 后才切换运行版本。 [GitHub Releases API](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) · [Docker Compose 健康等待](https://docs.docker.com/reference/cli/docker/compose/up/)

### 使用一个 Compose 文件启动已有镜像

已有本地镜像或可拉取的镜像时，只需将仓库中的 `docker-compose.image.yml` 放入部署目录，并记录本次使用的镜像标签。此入口直接启动镜像，镜像中已包含构建时接入的主题。

```bash
export MELOS_IMAGE=melos-blog-melos:your-version
docker compose -p melos -f docker-compose.image.yml up -d --wait
```

默认仅监听 `127.0.0.1:3000`。可用 `MELOS_PUBLISH=127.0.0.1:3001` 指定另一个本机端口。内容和状态默认挂载到 Compose 文件同目录下的 `data/content` 和 `data/state`。迁移已有站点时，启动前将同一时点的两份备份恢复到这两个目录，或设置 `CONTENT_DIR` 和 `STATE_DIR` 指向已恢复的目录。新站使用两个空目录并完成安装向导。

升级前保留数据备份与旧镜像标签。在同一 Compose 项目中将 `MELOS_IMAGE` 改成新标签，再运行同一条 `up` 命令。回退时使用旧标签，保持原项目名与挂载路径。涉及数据格式变更时，按版本说明处理备份恢复。

### 上传发布包

已有配套发布包时，把 `.tar.gz` 和同名的 `.tar.gz.sha256` 一起上传到服务器当前账户的主目录。回到服务器终端，在两个文件所在目录运行下面的命令。示例使用内含预构建镜像的 0.1.21 部署包。

```bash
cd "$HOME" && sha256sum -c melos-0.1.21-20261213-ready.tar.gz.sha256
```

看到 `melos-0.1.21-20261213-ready.tar.gz: OK` 后，按随包的《部署入口》解压，直接导入镜像。若显示 `FAILED`，重新上传压缩包和配套校验文件，再校验一次。若提示文件不存在，先用 `pwd` 和 `ls -lh` 核对目录与文件名。

### 从工作区自行打包

有完整的两个源码仓库时，直接把配套版本放在服务器同一父目录即可。从开发机部署当前工作区时，先在包含 `melos/` 和 `melos-theme-aria/` 的目录执行以下命令。它按工作区当前文件打包，因此也包含已验证但尚未入库的源码修改。包里只有应用构建文件和两个项目的源码，站点数据稍后单独传输。

```bash
release=20261213-01
staging="$(mktemp -d)"
mkdir -p "$staging/$release/melos" "$staging/$release/melos-theme-aria"

rsync -a --exclude='.DS_Store' --exclude='node_modules/' \
  --exclude='/src/themes/aria/' --exclude='/src/themes/installed-*/' \
  --exclude='/public/aria-brand/' --exclude='/public/aria-theme.js' \
  --exclude='/public/aria-theme-init.js' --exclude='/public/aria-sidebar-editor.js' \
  --exclude='/public/melos-source-themes/' \
  melos/src melos/public melos/scripts melos/cli \
  melos/package.json melos/package-lock.json melos/astro.config.mjs \
  melos/tsconfig.json melos/Dockerfile melos/.dockerignore melos/docker-compose.yml \
  "$staging/$release/melos/"

rsync -a --exclude='.DS_Store' --exclude='node_modules/' \
  melos-theme-aria/src melos-theme-aria/public \
  melos-theme-aria/theme.json melos-theme-aria/package.json \
  "$staging/$release/melos-theme-aria/"

COPYFILE_DISABLE=1 tar -czf "melos-source-$release.tar.gz" -C "$staging" "$release"
tar -tzf "melos-source-$release.tar.gz" | head -20
shasum -a 256 "melos-source-$release.tar.gz" > "melos-source-$release.tar.gz.sha256"
scp "melos-source-$release.tar.gz" "melos-source-$release.tar.gz.sha256" deploy@server.example.com:~/
```

也可以用宝塔文件管理器把两个文件上传到非网站目录。在服务器的上传目录运行 `sha256sum -c melos-source-20261213-01.tar.gz.sha256`，看到 `OK` 后解压。下面假设包上传到了当前账户的主目录。

```bash
install -d /opt/melos/releases
tar -xzf "$HOME/melos-source-20261213-01.tar.gz" -C /opt/melos/releases
export MELOS_RELEASE=/opt/melos/releases/20261213-01

cd "$MELOS_RELEASE/melos"
npm ci --omit=dev
npm run theme:install -- ../melos-theme-aria
```

同步成功后会看到 `aria 已同步`。此步骤根据 Aria 源码生成 Melos 构建时需要的主题文件。每次升级核心或 Aria 时，上传配套源码并在新的发布目录重新同步。若站点使用其他可信的源码主题，也在这一步通过 `npm run theme:install -- /path/to/theme-source` 安装。

## 3. 准备持久化目录

```bash
install -d -m 700 /etc/melos-blog /var/lib/melos-blog \
  /var/lib/melos-blog/data /var/lib/melos-blog/backups
```

| 目录 | 作用 |
| --- | --- |
| `/opt/melos/releases/<版本>/` | 每次发布的核心和主题源码 |
| `/etc/melos-blog/compose.env` | 当前镜像、端口、数据挂载路径 |
| `/var/lib/melos-blog/data/content/` | Markdown、站点配置、评论、友链及相关本地资源 |
| `/var/lib/melos-blog/data/state/` | 管理员凭证、会话密钥、API Token 哈希、随机后台入口、后台主题包及本地统计 |
| `/var/lib/melos-blog/backups/` | 受限的内容与状态备份 |

**全新站点**直接创建两个空目录。服务启动后会生成基础站点配置，完成安装后首页会显示一篇可编辑或删除的 `Hello World` 示例文章。已有站点迁移、升级或重启不会生成示例，删除后也不会重新生成。

```bash
install -d -m 700 /var/lib/melos-blog/data/content /var/lib/melos-blog/data/state
```

**迁移已有站点**先准备同一时点的 `content.tar.gz` 和 `state.tar.gz`，上传到私有目录，再从这一步恢复。若从已有 Docker 容器迁移，先在原环境确认该容器实际挂载的内容与状态宿主机路径：

```bash
docker inspect --format '{{range .Mounts}}{{println .Destination .Source}}{{end}}' <container-name>
```

其中 `/app/content` 和 `/app/state` 对应输出的两个宿主机路径。沿用原 Compose 项目和配置停止该实例，在原宿主机终端将这两个路径分别填入下面的变量，再打包。同一份归档可用 SCP 或宝塔文件管理器上传到新服务器的 `/var/lib/melos-blog/backups/`。

```bash
(
  set -eu
  umask 077
  source_content=/path/to/old/content
  source_state=/path/to/old/state
  test -f "$source_content/site.yml"
  test -n "$(ls -A "$source_state")"
  snapshot="$(mktemp -d)"
  mkdir -p "$snapshot/staging/content" "$snapshot/staging/state"
  cp -a "$source_content/." "$snapshot/staging/content/"
  cp -a "$source_state/." "$snapshot/staging/state/"
  tar -C "$snapshot/staging" -czf "$snapshot/content.tar.gz" content
  tar -C "$snapshot/staging" -czf "$snapshot/state.tar.gz" state
  printf '迁移归档目录 %s\n' "$snapshot"
)
```

完成备份后可恢复原实例。如果只是演练，可以继续使用旧站。正式切换时应冻结旧站写入，避免备份时点之后的文章或评论漏迁。已有同一时点的配对备份时，可直接上传这两个归档。状态归档和临时副本应按凭证文件保管。

服务器在首次启动前，确认目标目录为空，再恢复这对归档。下面的命令会在发现已有数据时以非零状态退出：

```bash
(
  set -eu
  data_dir=/var/lib/melos-blog/data
  test -z "$(ls -A "$data_dir")"
  tar -tzf /var/lib/melos-blog/backups/content.tar.gz >/dev/null
  tar -tzf /var/lib/melos-blog/backups/state.tar.gz >/dev/null
  tar --no-same-owner -xzf /var/lib/melos-blog/backups/content.tar.gz -C "$data_dir"
  tar --no-same-owner -xzf /var/lib/melos-blog/backups/state.tar.gz -C "$data_dir"
  test -f "$data_dir/content/site.yml"
  test -n "$(ls -A "$data_dir/state")"
)
```

恢复两份数据后可用原管理员凭证和已保存的后台路径登录，迁移域名时把路径接到新域名。如果来源版本使用固定后台地址，升级后按「恢复后台入口」获取新地址。只持有后台导出的内容包（`melos.json.gz`）时，从发布目录的 `melos/` 运行 `npm run import -- /path/to/melos.json.gz /var/lib/melos-blog/data/content`，目标应是新目录或空目录。随后按全新站点完成安装，重新发放客户端 Token，并恢复使用的后台主题包。静态快照适合保留公开页面，完整迁移请使用数据备份。

## 4. 构建并启动 Docker 服务

用终端编辑或宝塔文件管理器创建 `/etc/melos-blog/compose.env`：

```dotenv
MELOS_IMAGE=melos-blog-melos:20261213-01
MELOS_CONTAINER_NAME=melos-blog
MELOS_PUBLISH=127.0.0.1:3000
CONTENT_DIR=/var/lib/melos-blog/data/content
STATE_DIR=/var/lib/melos-blog/data/state
TRUST_PROXY=true
```

`MELOS_PUBLISH` 的端口是宿主机地址。遇到冲突时改为例如 `127.0.0.1:3100`，随后同步修改 SSH 隧道、健康检查和宝塔代理目标。容器内部仍使用 3000。由于公网流量经过本机 Nginx，应用可以信任由 Nginx 覆盖写入的转发头。

在服务器 Bash 终端执行：

```bash
chmod 600 /etc/melos-blog/compose.env
export MELOS_RELEASE=/opt/melos/releases/20261213-01

compose_melos() {
  docker compose --project-name melos-blog \
    --env-file /etc/melos-blog/compose.env \
    -f "$MELOS_RELEASE/melos/docker-compose.yml" "$@"
}

compose_melos config --quiet
compose_melos build melos
compose_melos up -d --no-build --wait --wait-timeout 90 melos
compose_melos ps
curl -fsS http://127.0.0.1:3000/healthz
```

成功时容器应为 `healthy`，健康检查返回 `{"status":"ok"}`。打开新的终端时，重新设置 `MELOS_RELEASE` 并定义 `compose_melos` 函数。之后用同一项目名和配置文件管理服务。[Docker Compose 启动参数](https://docs.docker.com/reference/cli/docker/compose/up/)

**新站点先完成首次安装，再配置公网反代。** 安装向导无需预设安装码。先从自己的电脑建立 SSH 隧道，然后用浏览器访问 `http://127.0.0.1:13000/admin/setup`，设置管理员账户并保存页面仅展示一次的后台路径和 API Token。以后登录时，把后台路径接在博客公开域名后。隧道命令所在终端要保持打开。

通过受限网络使用 HTTP 和 IP 地址时，同一个协议、地址及端口上的后台表单可以正常提交。HTTP 不加密传输，公网长期使用时请配置 HTTPS。

```bash
ssh -N -L 127.0.0.1:13000:127.0.0.1:3000 deploy@server.example.com
```

完整恢复后若 `/admin/setup` 意外打开安装向导，先核对 `STATE_DIR`、解压层级和读取权限。应确认读到正确状态再继续。

### 恢复后台入口

旧站首次启动新版后，会把随机后台路径写入原 `STATE_DIR`。升级后首次登录或忘记地址时，在服务器本地读取路径，再接到站点正式域名后。安装后的固定 `/admin`、`/admin/login` 和 `/admin/setup` 均返回 404。

Docker 部署使用同一个 Compose 项目读取正在运行的实例。

```bash
compose_melos exec -T melos npm run --silent admin:entry
```

Node 部署在 Melos 发行目录下使用进程管理器配置的状态目录。下面的路径对应本文示例。

```bash
cd "$MELOS_RELEASE/melos"
STATE_DIR=/var/lib/melos-blog/data/state npm run --silent admin:entry
```

## 5. 在宝塔配置反向代理和 HTTPS

1. 进入「网站 → 反向代理 → 添加反代」。域名填 `blog.example.com`，目标类型选 URL 地址，目标填 `http://127.0.0.1:3000`，发送域名保留为 `$http_host`。代理根路径 `/`，由 Melos 处理所有站点路由。此步骤适用于宝塔 Nginx 与宿主机服务在同一网络环境的常规部署。旧版面板可以通过已有站点的「反向代理」设置同一目标。[宝塔反向代理](https://docs.bt.cn/user-guide/site/reverse-proxy/)
2. 在反代项目的「设置 → 配置文件」查看已生成的代理配置。以下是根路径代理应有的内容。宝塔已生成 `location /` 时，在原有规则内补齐或修改，避免重复定义 `location` 或转发头。对根路径的代理缓存使用关闭状态，以保留登录、评论可见性与新发布内容的正确行为。

   ```nginx
   location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Host $http_host;
       proxy_set_header X-Forwarded-Host $http_host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-For $remote_addr;
       proxy_cache off;
   }
   ```

3. 在反代项目「SSL」申请或部署证书。证书可用且 `https://blog.example.com` 正常打开后，再开启强制 HTTPS。校验失败时检查 DNS、AAAA 记录及 80/443 是否可达。若使用 HTTP 验证，保留宝塔生成的证书挑战路径。
4. 通过公网 HTTPS 登录后台，打开「博客设置 → 常规设置」，将「博客地址」改为实际的 HTTPS 域名，确认时区和收录设置。新站在外观中选择 Aria。迁移站核对原有主题和永久链接设置，再检查文章地址、RSS、Sitemap、canonical 及图片引用。正文中手写的旧域名或图床链接需要单独处理。

宝塔的站点目录只承担入口配置。源代码、`CONTENT_DIR`、`STATE_DIR` 和备份目录应放在站点静态目录之外。Melos 走域名根路径部署，示例按 `https://blog.example.com/` 访问。

## 6. 上线验收

在服务器确认应用端口和公网入口：

```bash
curl -fsS http://127.0.0.1:3000/healthz
curl -fsS https://blog.example.com/healthz
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' \
  'https://blog.example.com/browse/search?q=melos'
```

站内搜索已启用时，旧搜索地址应返回 301，目标是 `/search?q=melos`。如果没启用搜索模块，该路由返回 404。

- 用无痕窗口打开首页、归档和一篇文章。若复刻验收站配置，检查站点名片的文章、分类、标签三项，确认广告位关闭，并观察 Banner 自动切换。到「首页与公告」检查轮播比例和图片显示方式，在「主题外观 → 网站背景」检查网格、底色或背景图。
- 用桌面和手机检查归档热力图、专注目录、搜索及页脚；检查友链、评论、Logo、图床和必要的 API 客户端。
- 用正式域名加保存的随机路径登录后台，确认固定 `/admin` 返回 404。保存测试草稿后用未登录窗口核对草稿不可见，再用「发布 → 确认发布」检查公开页面与 SEO。重启后用同一后台路径登录。
- 用 `compose_melos ps` 和 `compose_melos logs --tail=100 melos` 检查服务状态和启动错误。迁移正式流量前，确认旧站已停止接受写入。

### 验收评论邮件

打开「博客设置 → SMTP 服务」，用已保存的发件配置依次发送「收到新评论」和「博主回复评论」测试模板。测试使用示例内容，可指定测试收件邮箱。实际通知在「博客设置 → 评论设置」中分别开启。已公开的评论和回复会通过邮件定位到原楼层，待审评论只会在后台显示。迁移完整的 `STATE_DIR` 后，也请在新服务器重新测试 SMTP 出站连接。

### 配置页头和访问统计

在「博客设置 → 其他设置 → 页头与统计」填写代码。全局 Head 适用于所有公开页面，内容页 Head 适用于文章、独立页面和动态详情。统计代码栏支持直接粘贴 Umami 或 Google Analytics 的脚本，也可以同栏配置两者。Melos 按所填代码放行资源来源及对应上报地址。内置访问统计仍使用独立的开关。[Umami 跟踪代码](https://docs.umami.is/docs/collect-data) · [Google Analytics CSP](https://developers.google.com/tag-platform/security/guides/csp#google_analytics)

保存后用无痕窗口打开博客，再到统计平台查看实时数据。后台、已登录博主的前台页面、主题预览和离线快照省略这些附加代码。曾手工在源码中接入过统计的站点请移除旧脚本，避免重复统计。

## 7. 备份、升级与回滚

### 备份内容与状态

正式升级或迁移前在维护窗口停止 Melos，把实际挂载的两份数据成对备份。下面命令按本教程的目录布局运行。可在宝塔计划任务中按相同的停服窗口安排备份。归档需要受限权限，并另留一份受保护的异地副本。

```bash
(
  set -eu
  umask 077
  snapshot="$(mktemp -d /var/lib/melos-blog/backups/pre-update.XXXXXX)"
  trap 'compose_melos up -d --no-build --wait --wait-timeout 90 melos' EXIT

  compose_melos stop melos
  tar -C /var/lib/melos-blog/data -czf "$snapshot/content.tar.gz" content
  tar -C /var/lib/melos-blog/data -czf "$snapshot/state.tar.gz" state
  cp -p /etc/melos-blog/compose.env "$snapshot/compose.env"
  tar -tzf "$snapshot/content.tar.gz" >/dev/null
  tar -tzf "$snapshot/state.tar.gz" >/dev/null
  printf '备份目录 %s\n' "$snapshot"
)
```

### 升级与回滚镜像

#### 方式一：从公开 GitHub Releases 一键升级（推荐）

`daniellauyu/melos` 已公开开源，宿主机安装过一次预构建包（或已放置 `/opt/melos/upgrade-from-github.sh`）后，后续升级无需手动上传文件或配置 Token，直接执行：

```bash
# 直连 GitHub Releases 一键升级
sh /opt/melos/upgrade-from-github.sh

# 国内服务器可使用镜像加速前缀（仍严格校验 SHA-256，以下任选其一）
GITHUB_PROXY=https://gh-proxy.com/ sh /opt/melos/upgrade-from-github.sh
GITHUB_PROXY=https://ghfast.top/ sh /opt/melos/upgrade-from-github.sh
GITHUB_PROXY=https://ghproxy.net/ sh /opt/melos/upgrade-from-github.sh
# 或通过参数传入：
sh /opt/melos/upgrade-from-github.sh --proxy https://gh-proxy.com/
```

也可在 `/etc/melos-blog/compose.env` 中设置 `GITHUB_PROXY`。代理只用于下载镜像部署包，校验文件和升级脚本由 GitHub 直接提供。

脚本会自动获取最新正式 Release、校验 SHA-256、同步最新 `503.html` 到 `/var/lib/melos-blog/error/503.html`、停服成对备份 `CONTENT_DIR` 与 `STATE_DIR`，然后导入镜像。升级失败时会尝试恢复旧服务。可通过 `sh /opt/melos/upgrade-from-github.sh v0.1.33` 指定版本。

#### 方式二：手动上传离线包升级（推荐国内服务器下载较慢时使用）

如果服务器走代理下载 140MB+ 部署包依然较慢或超时，可在本地电脑下载后上传升级：

1. 在本地电脑打开 [GitHub Releases](https://github.com/daniellauyu/melos/releases)，下载对应架构的 3 个文件：
   - **AMD64**：`melos-bundle-<版本>-aria-<版本>-linux-amd64.tar.gz`、`...tar.gz.sha256`、`upgrade.sh`
   - **ARM64**：`melos-bundle-<版本>-aria-<版本>-linux-arm64.tar.gz`、`...tar.gz.sha256`、`upgrade-linux-arm64.sh`
2. 将这 3 个文件上传到服务器同一目录（例如 `/root` 或 `/tmp/melos-upgrade`）。
3. 在该目录执行升级脚本（ARM64 请替换为 `sh upgrade-linux-arm64.sh`）：

   ```bash
   cd /root && sh upgrade.sh
   ```

   脚本会自动校验 SHA-256、读取 `/etc/melos-blog/compose.env`、停服成对备份 `CONTENT_DIR` 与 `STATE_DIR`、导入新镜像并等待健康检查通过，同时更新宿主机上的升级脚本。

#### 方式三：源码构建升级

1. 记录当前发布目录和容器的镜像标签与 ID。保留旧镜像和对应 Compose 文件。构建新版本时，使用新的版本目录和镜像标签。
2. 按第 2 节上传并同步新源码。将当前终端的 `MELOS_RELEASE` 指向新目录。可以先构建候选镜像，构建期间旧容器继续服务：

   ```bash
   export MELOS_RELEASE=/opt/melos/releases/20261213-02
   MELOS_IMAGE=melos-blog-melos:20261213-02 compose_melos build melos
   ```

3. 做配对备份时，将 `MELOS_RELEASE` 临时指回旧发布目录，按上面的备份命令执行。备份完成后指向新发布目录，再切换镜像：

   ```bash
   export MELOS_RELEASE=/opt/melos/releases/20261213-02
   MELOS_IMAGE=melos-blog-melos:20261213-02 \
     compose_melos up -d --no-build --wait --wait-timeout 90 melos
   ```

4. 重复上线验收。通过后，将 `/etc/melos-blog/compose.env` 中的 `MELOS_IMAGE` 改为新标签，日后使用新发布目录。仅重启正在运行的容器仍会使用原来创建它的镜像，代码更新时需要构建并切换镜像。
5. 需要回滚时，在 `compose.env` 写回旧镜像标签，并将 `MELOS_RELEASE` 指回旧发布目录，运行 `compose_melos up -d --no-build --wait --wait-timeout 90 melos`。先验证旧镜像是否能读取现有数据。如果需要回退数据，停服后将配对备份解压到**另一个空目录**，修改 `CONTENT_DIR` 和 `STATE_DIR` 指向恢复目录，再启动和验收。保留原目录用于核对，避免覆盖升级后新增的内容。

## 8. 常见问题

| 现象 | 检查方式 |
| --- | --- |
| 公网 502，或容器一直未健康 | 先在服务器 `curl http://127.0.0.1:3000/healthz`，检查容器日志和实际监听端口。内网正常时再检查宝塔代理目标。 |
| HTTPS 能打开，后台登录或保存时返回 403 | 检查 `TRUST_PROXY=true`、转发头是否被 Nginx 正确覆盖，以及访问域名和实际协议。检查登录、保存时浏览器访问的是同一个 HTTPS 域名。 |
| 旧后台书签升级后返回 404 | 用服务端命令读取当前实例的随机路径，再用正式域名打开。[恢复后台入口](#恢复后台入口) |
| 迁移后出现安装向导或看不到文章 | 分别检查 `/app/content` 与 `/app/state` 的实际挂载路径、是否多套了一层目录、进程是否有读写权限。 |
| 首页回到默认主题，或仍看不到最新样式 | 检查是否在构建前完成 Aria 源码同步，是否用了配套的核心版本。用 `docker inspect --format '{{.Config.Image}} {{.Image}}' melos-blog` 核对当前容器，依次确认镜像标签、主题选择以及代理或浏览器缓存。 |
| 上传请求返回 413 | 检查宝塔 Nginx 的站点请求体上限，按实际上传需要调整。应用内的 Markdown、图片和主题包大小限制仍然有效。 |
| 图片或旧文章跳到原域名 | 检查后台「博客地址」、旧 URL 兼容规则和 Markdown 中的绝对链接。外部图床需要独立验证。 |
| 构建失败或报告权限错误 | 核对运行 `npm ci` 和同步 Aria 时的 Node 版本、镜像及 npm 源连通性，检查磁盘空间和目录权限。先解决构建问题，再更新运行容器。 |

## 使用宝塔 Node 项目

如果选择不使用容器，仍按第 2、3 节准备同一套源码和数据。用宝塔 Node.js 版本管理器安装满足项目要求的 LTS，并在与面板所选版本一致的终端执行：

```bash
cd /opt/melos/releases/20261213-01/melos
npm ci
npm run theme:install -- ../melos-theme-aria
npm run build
```

在宝塔「网站 → Node 项目」添加项目，工作目录选择上述 `melos/`，选择相同 Node 版本，启动项选 `npm start` 对应的 `start` 脚本，启用进程守护与开机自启。为该进程注入这些变量：

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
CONTENT_DIR=/var/lib/melos-blog/data/content
STATE_DIR=/var/lib/melos-blog/data/state
TRUST_PROXY=true
```

如果面板版本没有环境变量字段，可在服务工作目录放置私有 `.env` 并将自定义启动命令设为 `node --env-file=.env dist/server/entry.mjs`。确保面板选定的运行账号能读取项目文件，能穿过数据父目录，并能读写内容和状态目录。确认本机 `/healthz` 通过后，沿用第 4 节的首次安装方式、第 5 节的反代与第 6 节的验收。升级时在独立版本目录构建并在面板切换工作目录，保留旧构建以供回滚，数据仍按第 7 节成对备份。[宝塔 Node 项目管理](https://docs.bt.cn/user-guide/site/nodejs/)


## 9. 升级中宇航员 503 页面与宝塔 Nginx 兜底配置

Melos 在 [`deploy/503.html`](../deploy/503.html) 内置了一份完全自包含的宇航员太空对接动画「503 · Melos 正在升级」页面（零外链、零脚本、零 favicon 子请求，带 5 秒自动刷新与深浅色自适应）。使用 `upgrade.sh` 升级时，脚本会自动将该文件同步到 `/var/lib/melos-blog/error/503.html`。

首次配置时，先确保文件就位且宝塔 Nginx 运行用户（`www`）具备目录穿越与文件读取权限（避免 Nginx 返回 403）：

```bash
mkdir -p /var/lib/melos-blog/error
chmod 755 /var/lib/melos-blog /var/lib/melos-blog/error
chmod 644 /var/lib/melos-blog/error/503.html
```

然后在宝塔面板 → 站点「配置文件」的 `#ERROR-PAGE-START` 与 `#ERROR-PAGE-END` 之间粘贴 [`deploy/nginx-baota-fallback.conf`](../deploy/nginx-baota-fallback.conf) 对应的分流规则并保存：

- 浏览器访问在容器重启（502/503/504）时返回 `/var/lib/melos-blog/error/503.html`，并附带 `Cache-Control: no-store`、`Retry-After: 10`、`X-Robots-Tag: noindex, nofollow, noarchive`；
- `/api/*` 请求在升级窗口返回 `503` JSON `{"error":{"code":"upgrading","message":"Melos 正在升级，请稍后重试"}}`，不返回 HTML；
- `proxy_next_upstream` 会在返回 503 前短暂重试，抹平瞬时重启抖动。

### 本地与上线前验证方法

```bash
# 1. 临时停止后端容器，模拟升级停服窗口
docker stop melos-blog

# 2. 验证浏览器页面返回 503 自包含 HTML 与响应头
curl -i https://blog.example.com/

# 3. 验证 API 路由返回 503 JSON
curl -i https://blog.example.com/api/v1/whoami

# 4. 恢复容器（浏览器打开的 503 页面会在 5 秒内自动刷新恢复）
docker start melos-blog
```

## 10. 后台版本管理与 Aria 主题独立热更新

登录后台进入「系统管理 → 版本与更新（`/admin/updates`）」可分别管理 Melos 核心与 Aria 主题版本：

- **Aria 主题独立热更新**：`daniellauyu/melos-theme-aria` 已公开开源，样式（`theme.css`）与前端静态资源支持在后台免配置一键从 GitHub Releases 拉取，或手动上传 `.tar.gz`（在 `melos-theme-aria` 仓库运行 `npm run release:pack` 生成）热覆盖到 `STATE_DIR/theme-overrides/aria/`，**秒级生效且无需重启 Docker 容器**，并支持一键回滚到镜像内置版本。
- 若使用自建私有 Fork，可在 `/etc/melos-blog/compose.env` 中配置 `GITHUB_TOKEN` 与 `MELOS_ARIA_RELEASE_REPO`，或直接使用页面内的离线 `.tar.gz` 上传入口。
- **Melos 核心升级**：核心变更通过宿主机执行 `sh /opt/melos/upgrade-from-github.sh` 原子切换，升级期间配合上方 Nginx 规则向访客展示 503 升级页。
