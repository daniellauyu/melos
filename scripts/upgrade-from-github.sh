#!/bin/sh
set -eu

# 从 GitHub Release 一键下载并升级 Melos 生产 Docker 实例。
# 公开仓库免 Token 直接运行；私有仓库阶段可传入环境变量 GITHUB_TOKEN。
#
# 用法：
#   sh /opt/melos/upgrade-from-github.sh               # 升级到最新正式 Release
#   sh /opt/melos/upgrade-from-github.sh v0.1.32       # 升级到指定版本
#   sh /opt/melos/upgrade-from-github.sh --force       # 即使版本相同也强制重新加载
#   GITHUB_PROXY=https://gh-proxy.com/ sh /opt/melos/upgrade-from-github.sh  # 国内镜像加速下载

REPO="${MELOS_REPO:-daniellauyu/melos}"
ENV_FILE="${MELOS_ENV_FILE:-/etc/melos-blog/compose.env}"
GITHUB_PROXY="${GITHUB_PROXY:-}"
TARGET_TAG=""
FORCE=0

while [ $# -gt 0 ]; do
  arg="$1"
  shift
  case "$arg" in
    --force|-f) FORCE=1 ;;
    --proxy)
      test $# -gt 0 || { echo "错误：--proxy 需要传入加速前缀 URL" >&2; exit 2; }
      GITHUB_PROXY="$1"
      shift
      ;;
    --proxy=*)
      GITHUB_PROXY="${arg#--proxy=}"
      ;;
    -h|--help)
      echo "用法：sh $0 [vX.Y.Z] [--force] [--proxy https://gh-proxy.com/]"
      echo "环境变量：MELOS_REPO（默认 daniellauyu/melos）、MELOS_ENV_FILE（默认 /etc/melos-blog/compose.env）、GITHUB_PROXY（国内下载加速前缀，如 https://gh-proxy.com/）、GITHUB_TOKEN（私有仓库可选）"
      exit 0
      ;;
    v[0-9]*) TARGET_TAG="$arg" ;;
    [0-9]*.[0-9]*.[0-9]*) TARGET_TAG="v$arg" ;;
    *) echo "错误：未知参数 $arg" >&2; exit 2 ;;
  esac
done

if [ -z "$GITHUB_PROXY" ] && [ -f "$ENV_FILE" ]; then
  GITHUB_PROXY=$(awk -F= '/^GITHUB_PROXY=/{sub(/^GITHUB_PROXY=/,""); print; exit}' "$ENV_FILE" || true)
fi
if [ -n "$GITHUB_PROXY" ]; then
  GITHUB_PROXY="${GITHUB_PROXY%/}/"
fi

case "$(uname -m)" in
  x86_64|amd64) ARCH="amd64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  *) echo "错误：不支持的服务器架构 $(uname -m)" >&2; exit 1 ;;
esac

if [ -n "$TARGET_TAG" ]; then
  API_URL="https://api.github.com/repos/${REPO}/releases/tags/${TARGET_TAG}"
else
  API_URL="https://api.github.com/repos/${REPO}/releases/latest"
fi

TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

echo "==> [1/4] 查询 GitHub Release（${REPO}，架构 linux/${ARCH}）..."
if [ -n "${GITHUB_TOKEN:-}" ]; then
  curl -fsSL \
    -H "Accept: application/vnd.github+json" \
    -H "Authorization: Bearer ${GITHUB_TOKEN}" \
    -H "User-Agent: melos-upgrader" \
    "$API_URL" -o "$TMPDIR/release.json"
else
  curl -fsSL \
    -H "Accept: application/vnd.github+json" \
    -H "User-Agent: melos-upgrader" \
    "$API_URL" -o "$TMPDIR/release.json"
fi

parse_release() {
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$TMPDIR/release.json" "$ARCH" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], 'r', encoding='utf-8'))
arch = sys.argv[2]
tag = data.get('tag_name', '')
assets = data.get('assets', [])
def find(pred):
    for a in assets:
        if pred(a.get('name', '')):
            return a.get('name', ''), a.get('url', ''), a.get('browser_download_url', '')
    return '', '', ''
tar_name, tar_api, tar_web = find(lambda n: n.endswith(f'-linux-{arch}.tar.gz'))
sha_name, sha_api, sha_web = find(lambda n: n == f'{tar_name}.sha256') if tar_name else ('', '', '')
upg_name, upg_api, upg_web = find(lambda n: n == f'upgrade-linux-{arch}.sh')
if not upg_name:
    upg_name, upg_api, upg_web = find(lambda n: n == 'upgrade.sh')
print(f"TAG={tag}")
print(f"TAR_NAME={tar_name}")
print(f"TAR_API={tar_api}")
print(f"TAR_WEB={tar_web}")
print(f"SHA_NAME={sha_name}")
print(f"SHA_API={sha_api}")
print(f"SHA_WEB={sha_web}")
print(f"UPG_NAME={upg_name}")
print(f"UPG_API={upg_api}")
print(f"UPG_WEB={upg_web}")
PY
  elif command -v node >/dev/null 2>&1; then
    node -e '
const fs = require("node:fs");
const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const arch = process.argv[2];
const assets = data.assets || [];
const find = (fn) => assets.find((a) => fn(a.name || "")) || {};
const tar = find((n) => n.endsWith(`-linux-${arch}.tar.gz`));
const sha = tar.name ? find((n) => n === `${tar.name}.sha256`) : {};
const archUpgrade = find((n) => n === `upgrade-linux-${arch}.sh`);
const upg = archUpgrade.name ? archUpgrade : find((n) => n === "upgrade.sh");
console.log(`TAG=${data.tag_name || ""}`);
console.log(`TAR_NAME=${tar.name || ""}`);
console.log(`TAR_API=${tar.url || ""}`);
console.log(`TAR_WEB=${tar.browser_download_url || ""}`);
console.log(`SHA_NAME=${sha.name || ""}`);
console.log(`SHA_API=${sha.url || ""}`);
console.log(`SHA_WEB=${sha.browser_download_url || ""}`);
console.log(`UPG_NAME=${upg.name || ""}`);
console.log(`UPG_API=${upg.url || ""}`);
console.log(`UPG_WEB=${upg.browser_download_url || ""}`);
' "$TMPDIR/release.json" "$ARCH"
  else
    echo "错误：需要 python3 或 node 来解析 GitHub Release 元数据。" >&2
    exit 1
  fi
}

parse_release > "$TMPDIR/meta.env"
while IFS= read -r field; do
  value=${field#*=}
  case "${field%%=*}" in
    TAG) TAG="$value" ;;
    TAR_NAME) TAR_NAME="$value" ;;
    TAR_API) TAR_API="$value" ;;
    TAR_WEB) TAR_WEB="$value" ;;
    SHA_NAME) SHA_NAME="$value" ;;
    SHA_API) SHA_API="$value" ;;
    SHA_WEB) SHA_WEB="$value" ;;
    UPG_NAME) UPG_NAME="$value" ;;
    UPG_API) UPG_API="$value" ;;
    UPG_WEB) UPG_WEB="$value" ;;
  esac
done < "$TMPDIR/meta.env"

test -n "${TAG:-}" || { echo "错误：未获取到有效的 Release 标签。" >&2; exit 1; }
test -n "${TAR_NAME:-}" || { echo "错误：Release ${TAG} 中未找到 linux/${ARCH} 部署包。" >&2; exit 1; }
test -n "${SHA_NAME:-}" || { echo "错误：Release ${TAG} 缺少校验文件 ${TAR_NAME}.sha256。" >&2; exit 1; }
test -n "${UPG_NAME:-}" || { echo "错误：Release ${TAG} 缺少 linux/${ARCH} 升级脚本。" >&2; exit 1; }
case "$TAR_NAME" in
  *[!a-zA-Z0-9._-]*) echo "错误：部署包文件名无效。" >&2; exit 1 ;;
esac

TARGET_VER="${TAG#v}"
CURRENT_VER=""
if [ -f "$ENV_FILE" ]; then
  CURRENT_IMAGE=$(awk -F= '/^MELOS_IMAGE=/{sub(/^MELOS_IMAGE=/,""); print; exit}' "$ENV_FILE" || true)
  CURRENT_VER=$(printf '%s' "$CURRENT_IMAGE" | sed -n 's/.*core-\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p')
fi

echo "==> [2/4] 目标版本：v${TARGET_VER}（当前已安装：${CURRENT_VER:-未知}）"
if [ "$FORCE" -ne 1 ] && [ -n "$CURRENT_VER" ] && [ "$CURRENT_VER" = "$TARGET_VER" ]; then
  echo "当前已是最新版本 v${TARGET_VER}，无需升级（如需强制重装请加 --force）。"
  exit 0
fi

download_asset() {
  api_url="$1"
  web_url="$2"
  dest="$3"
  proxy="$4"
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    curl -fSL \
      -H "Accept: application/octet-stream" \
      -H "Authorization: Bearer ${GITHUB_TOKEN}" \
      -H "User-Agent: melos-upgrader" \
      "$api_url" -o "$dest"
  else
    target_url="${proxy}${web_url}"
    curl -fSL -H "User-Agent: melos-upgrader" "$target_url" -o "$dest"
  fi
}

echo "==> [3/4] 下载并校验部署包 ${TAR_NAME}..."
download_asset "$SHA_API" "$SHA_WEB" "$TMPDIR/$SHA_NAME" ""
download_asset "$TAR_API" "$TAR_WEB" "$TMPDIR/$TAR_NAME" "$GITHUB_PROXY"
expected=$(awk 'NR == 1 {print tolower($1); exit}' "$TMPDIR/$SHA_NAME")
if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "$TMPDIR/$TAR_NAME")
else
  actual=$(shasum -a 256 "$TMPDIR/$TAR_NAME")
fi
test "${actual%% *}" = "$expected" || { echo "错误：部署包 SHA-256 校验失败。" >&2; exit 1; }
printf '%s  %s\n' "$expected" "$TAR_NAME" > "$TMPDIR/$SHA_NAME"
download_asset "$UPG_API" "$UPG_WEB" "$TMPDIR/$UPG_NAME" ""

echo "==> [4/4] 执行升级脚本..."
sh "$TMPDIR/$UPG_NAME"
