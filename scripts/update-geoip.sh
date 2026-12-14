#!/bin/sh
set -eu

# 下载并校验 lionsoul2014/ip2region v4 xdb 离线数据库（锁定 commit 与 SHA-256）。
SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
TARGET="${SCRIPT_DIR}/../src/assets/geoip/ip2region_v4.xdb"
COMMIT="6a276cc7c4f9f2d7ff1d8ace14b91af59752f943"
URL="https://raw.githubusercontent.com/lionsoul2014/ip2region/${COMMIT}/data/ip2region_v4.xdb"
EXPECTED_SHA256="46249ad1b33bcaa4cc37475b93746cec2b00acffc3316cc4f56167ac821ea2ad"

mkdir -p "$(dirname "$TARGET")"
TMP=$(mktemp "${TARGET}.XXXXXX")
trap 'rm -f "$TMP"' EXIT

echo "==> 下载 ip2region_v4.xdb (${COMMIT})..."
curl -fsSL "$URL" -o "$TMP"

if command -v sha256sum >/dev/null 2>&1; then
  ACTUAL=$(sha256sum "$TMP" | awk '{print $1}')
else
  ACTUAL=$(shasum -a 256 "$TMP" | awk '{print $1}')
fi

if [ "$ACTUAL" != "$EXPECTED_SHA256" ]; then
  echo "错误：SHA-256 校验失败（期望 ${EXPECTED_SHA256}，实际 ${ACTUAL}）" >&2
  exit 1
fi

mv -f "$TMP" "$TARGET"
chmod 644 "$TARGET"
echo "已更新离线 IP 数据库：${TARGET} (${ACTUAL})"
