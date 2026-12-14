export interface ReleaseAssetInfo {
  name: string;
  apiUrl: string;
  downloadUrl: string;
  size: number;
}

export interface ReleaseCheckResult {
  repo: string;
  ok: boolean;
  error?: string;
  tag?: string;
  version?: string;
  publishedAt?: string;
  htmlUrl?: string;
  notes?: string;
  tarballAsset?: ReleaseAssetInfo;
  checksumAsset?: ReleaseAssetInfo;
  sourceTarballUrl?: string;
  checkedAt: string;
}

const CACHE_TTL_MS = 10 * 60_000;
const cache = new Map<string, { expiresAt: number; result: ReleaseCheckResult }>();

export function defaultMelosRepo(): string {
  return process.env.MELOS_RELEASE_REPO?.trim() || 'daniellauyu/melos';
}

export function defaultAriaRepo(): string {
  return process.env.MELOS_ARIA_RELEASE_REPO?.trim() || 'daniellauyu/melos-theme-aria';
}

export function normalizeSemver(raw?: string): string {
  const cleaned = (raw ?? '').trim().replace(/^v/iu, '');
  return /^\d+\.\d+\.\d+$/u.test(cleaned) ? cleaned : '';
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeSemver(a).split('.').map(Number);
  const pb = normalizeSemver(b).split('.').map(Number);
  if (pa.length !== 3 || pb.length !== 3) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i]! > pb[i]!) return 1;
    if (pa[i]! < pb[i]!) return -1;
  }
  return 0;
}

function githubHeaders(accept = 'application/vnd.github+json'): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim();
  return {
    Accept: accept,
    'User-Agent': 'melos-update-checker',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function checkLatestRelease(
  repo: string,
  options: { force?: boolean; assetPrefix?: string } = {},
): Promise<ReleaseCheckResult> {
  const now = Date.now();
  const key = `${repo}::${options.assetPrefix ?? ''}`;
  const cached = cache.get(key);
  if (!options.force && cached && cached.expiresAt > now) {
    return cached.result;
  }

  const checkedAt = new Date(now).toISOString();
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: githubHeaders(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const hint = res.status === 404
        ? '未找到公开 Release（若为私有仓库，请配置 GITHUB_TOKEN 或先发布一个正式 Release）'
        : res.status === 403
          ? 'GitHub API 访问受限，请稍后重试或配置 GITHUB_TOKEN'
          : `GitHub API 返回 HTTP ${res.status}`;
      const result: ReleaseCheckResult = { repo, ok: false, error: hint, checkedAt };
      cache.set(key, { expiresAt: now + 60_000, result });
      return result;
    }
    const data = await res.json() as {
      tag_name?: string;
      published_at?: string;
      html_url?: string;
      body?: string;
      tarball_url?: string;
      assets?: Array<{ name?: string; url?: string; browser_download_url?: string; size?: number }>;
    };
    const tag = data.tag_name ?? '';
    const version = normalizeSemver(tag);
    const assets: ReleaseAssetInfo[] = (data.assets ?? [])
      .filter((a): a is Required<Pick<typeof a, 'name' | 'url' | 'browser_download_url'>> & { size?: number } =>
        Boolean(a.name && a.url && a.browser_download_url))
      .map((a) => ({
        name: a.name,
        apiUrl: a.url,
        downloadUrl: a.browser_download_url,
        size: Number(a.size ?? 0),
      }));

    const prefix = options.assetPrefix ?? '';
    const tarballAsset = assets.find((a) => a.name.endsWith('.tar.gz') && (!prefix || a.name.startsWith(prefix)))
      ?? assets.find((a) => a.name.endsWith('.tar.gz'));
    const checksumAsset = tarballAsset
      ? assets.find((a) => a.name === `${tarballAsset.name}.sha256`)
      : undefined;

    const result: ReleaseCheckResult = {
      repo,
      ok: true,
      tag,
      version: version || undefined,
      publishedAt: data.published_at,
      htmlUrl: data.html_url,
      notes: (data.body ?? '').trim().slice(0, 4000),
      tarballAsset,
      checksumAsset,
      sourceTarballUrl: data.tarball_url,
      checkedAt,
    };
    cache.set(key, { expiresAt: now + CACHE_TTL_MS, result });
    return result;
  } catch (err) {
    const result: ReleaseCheckResult = {
      repo,
      ok: false,
      error: err instanceof Error ? `检查更新失败：${err.message}` : '检查更新失败。',
      checkedAt,
    };
    cache.set(key, { expiresAt: now + 30_000, result });
    return result;
  }
}

export async function downloadReleaseBinary(asset: ReleaseAssetInfo): Promise<Buffer> {
  const hasToken = Boolean(process.env.GITHUB_TOKEN?.trim());
  const url = hasToken ? asset.apiUrl : asset.downloadUrl;
  const headers = githubHeaders(hasToken ? 'application/octet-stream' : '*/*');
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    throw new Error(`下载主题包失败（HTTP ${res.status}）。`);
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function downloadReleaseSha256(asset: ReleaseAssetInfo): Promise<string | undefined> {
  try {
    const buf = await downloadReleaseBinary(asset);
    const match = /^([a-f0-9]{64})\b/iu.exec(buf.toString('utf8').trim());
    return match?.[1]?.toLowerCase();
  } catch {
    return undefined;
  }
}
