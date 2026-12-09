import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import packageInfo from '../../package.json';
import { requestOrigin } from '../utils/security';

export interface CliBundle {
  bytes: Buffer;
  sha256: string;
  version: string;
  size: number;
}

let cachedBundle: { mtimeMs: number; size: number; bundle: CliBundle } | null = null;

function cliBundlePath(): string {
  return path.resolve(process.cwd(), 'dist', 'cli', 'melos.mjs');
}

function cliSkillPath(): string {
  return path.resolve(process.cwd(), 'cli', 'skills', 'melos-publishing', 'SKILL.md');
}

/** 规范化并校验用于生成安装脚本的站点源地址（严禁包含任何 Shell / PowerShell 特殊字符）。 */
export function safeCliOrigin(raw: string): string {
  const parsed = new URL(raw);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('无效的站点源地址');
  }
  if (!/^[a-zA-Z0-9.:[\]-]+$/u.test(parsed.host)) {
    throw new Error('无效的站点主机名');
  }
  return parsed.origin;
}

/** 解析对外展示或脚本下载用的站点地址：优先使用本次请求的真实 Origin，其次回退 site.url。 */
export function resolveCliOrigin(request: Request, siteUrl: string, trustProxy: boolean): string {
  const fromReq = requestOrigin(request, new URL(request.url), trustProxy);
  if (fromReq) {
    try {
      return safeCliOrigin(fromReq);
    } catch {
      // fall through
    }
  }
  return safeCliOrigin(siteUrl || 'http://127.0.0.1:3000');
}

/** 读取构建好的独立单文件 Melos CLI（按 mtime + size 内存缓存）。 */
export async function loadCliBundle(): Promise<CliBundle | null> {
  const file = cliBundlePath();
  try {
    const info = await stat(file);
    if (!info.isFile()) return null;
    if (cachedBundle && cachedBundle.mtimeMs === info.mtimeMs && cachedBundle.size === info.size) {
      return cachedBundle.bundle;
    }
    const bytes = await readFile(file);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const bundle: CliBundle = {
      bytes,
      sha256,
      version: packageInfo.version,
      size: bytes.length,
    };
    cachedBundle = { mtimeMs: info.mtimeMs, size: info.size, bundle };
    return bundle;
  } catch {
    return null;
  }
}

export async function loadCliSkillMarkdown(): Promise<string> {
  return readFile(cliSkillPath(), 'utf8');
}

/** 生成 macOS / Linux 一键安装脚本（POSIX sh，不要求 sudo，校验 SHA-256）。 */
export function renderInstallSh(origin: string, version: string, sha256: string): string {
  const safeOrigin = safeCliOrigin(origin);
  return `#!/bin/sh
# Melos CLI 一键安装脚本 —— 由 ${safeOrigin} 提供（版本 v${version}）
set -eu

MELOS_SERVER_URL="${safeOrigin}"
MELOS_VERSION="${version}"
MELOS_SHA256="${sha256}"
DIR="\${MELOS_INSTALL_DIR:-$HOME/.local/bin}"

if ! command -v node >/dev/null 2>&1; then
  echo "错误：本机未检测到 Node.js（需要 Node.js 22+）。请先安装 Node.js 后重试。" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "错误：当前 Node.js 版本过低（$(node -v)），Melos CLI 建议使用 Node.js 22+。" >&2
  exit 1
fi

mkdir -p "$DIR"
TMP="$(mktemp "\${TMPDIR:-/tmp}/melos-cli.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

DOWNLOAD_URL="$MELOS_SERVER_URL/cli/melos.mjs"
echo "正在从 $MELOS_SERVER_URL 下载 Melos CLI v$MELOS_VERSION ..."

if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$DOWNLOAD_URL" -o "$TMP"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$TMP" "$DOWNLOAD_URL"
else
  echo "错误：需要 curl 或 wget 以下载 Melos CLI。" >&2
  exit 1
fi

if [ -n "$MELOS_SHA256" ]; then
  ACTUAL=""
  if command -v sha256sum >/dev/null 2>&1; then
    ACTUAL="$(sha256sum "$TMP" | awk '{print $1}')"
  elif command -v shasum >/dev/null 2>&1; then
    ACTUAL="$(shasum -a 256 "$TMP" | awk '{print $1}')"
  fi
  if [ -n "$ACTUAL" ] && [ "$ACTUAL" != "$MELOS_SHA256" ]; then
    echo "错误：文件校验失败（期望 $MELOS_SHA256，实际 $ACTUAL），已取消安装。" >&2
    exit 1
  fi
fi

chmod 0755 "$TMP"
mv -f "$TMP" "$DIR/melos"

echo ""
echo "✓ Melos CLI v$MELOS_VERSION 已安装到 $DIR/melos"
case ":\${PATH:-}:" in
  *":$DIR:"*) ;;
  *)
    echo ""
    echo "提示：$DIR 尚未加入 PATH，请将下面这行加入 ~/.zshrc 或 ~/.bashrc 后重开终端："
    echo "  export PATH=\\"$DIR:\\$PATH\\""
    ;;
esac
echo ""
echo "下一步，授权登录当前站点："
echo "  melos login $MELOS_SERVER_URL"
`;
}

/** 生成 Windows PowerShell 一键安装脚本（用户目录安装、SHA-256 校验并写入 melos.cmd）。 */
export function renderInstallPs1(origin: string, version: string, sha256: string): string {
  const safeOrigin = safeCliOrigin(origin);
  return `# Melos CLI Windows 安装脚本 —— 由 ${safeOrigin} 提供（版本 v${version}）
$ErrorActionPreference = 'Stop'

$ServerUrl = '${safeOrigin}'
$Version = '${version}'
$ExpectedHash = '${sha256}'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error '本机未检测到 Node.js（需要 Node.js 22+）。请先安装 Node.js 后重试。'
  exit 1
}

$InstallRoot = if ($env:MELOS_INSTALL_DIR) { $env:MELOS_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Melos\\bin' }
New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null

$ScriptPath = Join-Path $InstallRoot 'melos.mjs'
$CmdPath = Join-Path $InstallRoot 'melos.cmd'
$TmpPath = Join-Path ([System.IO.Path]::GetTempPath()) ("melos-cli-" + [guid]::NewGuid().ToString('N') + '.mjs')

Write-Host "正在从 $ServerUrl 下载 Melos CLI v$Version ..."
Invoke-WebRequest -UseBasicParsing -Uri "$ServerUrl/cli/melos.mjs" -OutFile $TmpPath

if ($ExpectedHash) {
  $ActualHash = (Get-FileHash -Path $TmpPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($ActualHash -ne $ExpectedHash.ToLowerInvariant()) {
    Remove-Item -Force -ErrorAction SilentlyContinue $TmpPath
    Write-Error "文件校验失败（期望 $ExpectedHash，实际 $ActualHash），已取消安装。"
    exit 1
  }
}

Move-Item -Force $TmpPath $ScriptPath
$CmdBody = "@echo off\`r\`nnode \`"%~dp0melos.mjs\`" %*"
Set-Content -Path $CmdPath -Encoding ASCII -Value $CmdBody

$UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if (-not $UserPath -or ($UserPath -split ';' | Where-Object { $_ -eq $InstallRoot }).Count -eq 0) {
  $NewPath = if ($UserPath) { "$UserPath;$InstallRoot" } else { $InstallRoot }
  [Environment]::SetEnvironmentVariable('Path', $NewPath, 'User')
  $env:Path = "$env:Path;$InstallRoot"
}

Write-Host ""
Write-Host "✓ Melos CLI v$Version 已安装到 $CmdPath"
Write-Host "下一步，授权登录当前站点："
Write-Host "  melos login $ServerUrl"
`;
}
