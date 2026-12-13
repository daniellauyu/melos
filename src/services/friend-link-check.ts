import { lookup, Resolver } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { ELEMENT_NODE, TEXT_NODE, parse, type DocumentNode, type Node } from 'ultrahtml';
import { friendHost, friendUrl, validBacklink, type FriendLink } from '../schema/friend-links';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(network, prefix, 'ipv4');

class UnavailableProbe extends Error {}
class BacklinkConnectionError extends UnavailableProbe {}
class RemoteResponseError extends Error {}
const maxBytes = 2 * 1024 * 1024;
const excluded = new Set(['script', 'style', 'template', 'noscript', 'textarea', 'iframe', 'xmp', 'svg']);
const commentContent = /(?:^|[\s_-])(?:comments(?:-area|-list|-section)?|comment-(?:body|content|list|item|reply|thread|template)|twikoo)(?=$|[\s_-])/iu;
function* elements(document: DocumentNode) {
  const nodes: Node[] = [...document.children].reverse();
  while (nodes.length) {
    const node = nodes.pop()!;
    if (node.type !== ELEMENT_NODE || excluded.has(node.name.toLowerCase()) || 'hidden' in node.attributes) continue;
    if (commentContent.test(`${node.attributes.id ?? ''} ${node.attributes.class ?? ''}`)) continue;
    yield node;
    for (let i = node.children.length - 1; i >= 0; i--) nodes.push(node.children[i]!);
  }
}

function decodeHref(input: string) {
  return input.replace(/&#(?:x([0-9a-f]{1,6})|([0-9]{1,7}));/giu, (match, hex, decimal) => {
    const point = hex ? parseInt(hex, 16) : Number(decimal);
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  }).replace(/&amp;/gu, '&');
}

function* pageAnchors(html: string, page: URL) {
  const document: DocumentNode = parse(html);
  const baseElement = [...elements(document)].find((element) => element.name.toLowerCase() === 'base' && element.attributes.href);
  const baseHref = decodeHref(baseElement?.attributes.href ?? '');
  const base = URL.canParse(baseHref, page) ? new URL(baseHref, page) : page;
  for (const element of elements(document)) {
    if (element.name.toLowerCase() !== 'a' || !element.attributes.href) continue;
    const href = decodeHref(element.attributes.href);
    if (URL.canParse(href, base)) yield { url: new URL(href, base), element };
  }
}

export function hasFriendBacklink(html: string, page: URL, ownUrl: string) {
  const own = new URL(ownUrl);
  return [...pageAnchors(html, page)].some(({ url }) => matchesBacklink(url, own));
}

function matchesBacklink(url: URL, own: URL) {
  const pathname = (url: URL) => url.pathname.replace(/\/+$/u, '');
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    && url.port === own.port && friendHost(url.href) === friendHost(own.href) && pathname(url) === pathname(own);
}

export function hasMixSpaceBacklink(payload: unknown, ownUrl: string) {
  if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) {
    throw new UnavailableProbe('公开友链接口返回了无法识别的数据');
  }
  const own = new URL(ownUrl);
  return payload.data.some((item) => item && item.state === 0 && item.hide === false
    && typeof item.url === 'string' && URL.canParse(item.url) && matchesBacklink(new URL(item.url), own));
}

export function findFriendPages(html: string, page: URL) {
  const candidates = new Set<string>();
  for (const { url, element } of pageAnchors(html, page)) {
    if (friendHost(url.href) !== friendHost(page.href) || url.pathname === page.pathname || url.search
        || !friendUrl.safeParse(url.href).success) continue;
    const label = [element.attributes.title, element.attributes['aria-label'],
      ...element.children.map((node) => node.type === TEXT_NODE ? node.value : '')].join(' ').trim();
    const named = /^(?:友情链接|友链(?:列表)?|朋友们|friendly links|friends|blogroll|links)$/iu.test(label);
    const known = /\/(?:friend-?links?|friends?|links?|blogroll|flinks)(?:\/|\.html?)?$/iu.test(url.pathname);
    if (!named && !known) continue;
    url.hash = '';
    candidates.add(url.href);
  }
  return [...candidates].slice(0, 3);
}

type PageFormat = 'none' | 'html' | 'json';
type ProbeResult = { redirect: string } | { body: string };
const contentTypes = { html: /^(?:text\/html|application\/xhtml\+xml)(?:;|$)/iu, json: /^application\/json(?:;|$)/iu };
function probe(url: URL, address: string, signal: AbortSignal, format: PageFormat): Promise<ProbeResult> {
  const secure = url.protocol === 'https:';
  return new Promise((resolve, reject) => {
    const request = (secure ? httpsRequest : httpRequest)({
      hostname: address, port: secure ? 443 : 80, servername: url.hostname,
      path: url.pathname + url.search, method: 'GET', agent: false, signal,
      headers: { Host: url.host, 'User-Agent': 'Melos-Friend-Link-Check/1.0', Accept: format === 'json' ? 'application/json' : 'text/html,application/xhtml+xml', 'Accept-Encoding': 'identity' },
    }, async (response) => {
      try {
        const status = response.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
          resolve({ redirect: response.headers.location });
          return;
        }
        if ([401, 403, 429].includes(status) || status >= 500) {
          throw new UnavailableProbe(`对方返回 HTTP ${status}，暂时无法确认`);
        }
        if (status < 200 || status >= 300) throw new RemoteResponseError(`对方返回 HTTP ${status}`);
        if (format === 'none') { resolve({ body: '' }); return; }
        if (!contentTypes[format].test(response.headers['content-type'] ?? '')
            || !['identity', undefined].includes(response.headers['content-encoding'])) throw new UnavailableProbe('对方未返回可读取的页面或友链数据');
        const chunks: Buffer[] = [];
        let bytes = 0;
        for await (const chunk of response as AsyncIterable<Buffer>) {
          bytes += chunk.length;
          if (bytes > maxBytes) throw new UnavailableProbe('检查页面超过 2 MB，暂时无法确认');
          chunks.push(chunk);
        }
        resolve({ body: Buffer.concat(chunks).toString('utf8') });
      } catch (error) {
        reject(error);
      } finally {
        response.destroy();
      }
    });
    request.on('error', reject);
    request.end();
  });
}

async function resolvePublicAddresses(hostname: string, signal: AbortSignal): Promise<string[]> {
  const servers = (process.env.FRIEND_CHECK_DNS ?? '').split(',').map((value) => value.trim()).filter((value) => isIP(value));
  if (!servers.length) return (await lookup(hostname, { all: true, family: 4 })).map(({ address }) => address);
  const results = await Promise.allSettled(servers.slice(0, 3).map(async (server) => {
    const resolver = new Resolver({ timeout: 1800, tries: 1 });
    resolver.setServers([server]);
    const abort = () => resolver.cancel();
    signal.addEventListener('abort', abort, { once: true });
    try { return await resolver.resolve4(hostname); }
    finally { signal.removeEventListener('abort', abort); }
  }));
  const addresses = [...new Set(results.flatMap((result) => result.status === 'fulfilled' ? result.value : []))];
  if (addresses.length) return addresses;
  if (results.some((result) => result.status === 'rejected' && !['ENOTFOUND', 'ENODATA'].includes(result.reason?.code))) {
    throw new UnavailableProbe('DNS 暂时不可用，未能检查');
  }
  return [];
}

async function probeAddresses(url: URL, addresses: string[], signal: AbortSignal, format: PageFormat) {
  const remaining = new AbortController();
  const attempt = AbortSignal.any([signal, remaining.signal, AbortSignal.timeout(5000)]);
  try {
    return await Promise.any(addresses.slice(0, 4).map((address) => probe(url, address, attempt, format)));
  } catch (error) {
    if (!(error instanceof AggregateError)) throw error;
    const uncertain = error.errors.find((reason) => reason instanceof UnavailableProbe);
    if (uncertain) throw uncertain;
    if (error.errors.every((reason) => reason instanceof RemoteResponseError)) throw error.errors[0];
    if (format !== 'none') throw new BacklinkConnectionError('连接失败或超时，暂时无法确认反链');
    throw new Error('连接失败或超时');
  } finally {
    remaining.abort();
  }
}

async function loadPage(rawUrl: string, siteHost: string, format: PageFormat, signal: AbortSignal) {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= 4; hop++) {
    signal.throwIfAborted();
    if (!friendUrl.safeParse(url.href).success || friendHost(url.href) !== siteHost) throw new UnavailableProbe('仅能检查登记域名内的公开地址');
    const addresses = await resolvePublicAddresses(url.hostname, signal).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOTFOUND' || error.code === 'ENODATA') return [];
      throw new UnavailableProbe('DNS 暂时不可用，未能检查');
    });
    signal.throwIfAborted();
    if (!addresses.length) throw new Error('域名没有可用的 IPv4 地址');
    if (addresses.some((address) => blocked.check(address, 'ipv4'))) {
      throw new UnavailableProbe('DNS 返回私有或保留地址，未能检查');
    }
    const result = await probeAddresses(url, addresses, signal, format).catch((error: unknown) => {
      if (!(error instanceof BacklinkConnectionError) || signal.aborted) throw error;
      return probeAddresses(url, addresses, signal, format);
    });
    if ('body' in result) return { url, body: result.body };
    if (!URL.canParse(result.redirect, url)) throw new Error('对方返回了无效的跳转地址');
    url = new URL(result.redirect, url);
  }
  throw new Error('对方网站跳转次数过多');
}

async function findBacklink(page: { url: URL; body: string }, ownUrl: string, signal: AbortSignal) {
  if (hasFriendBacklink(page.body, page.url, ownUrl)) return true;
  if (!/\/friends\/?$/u.test(page.url.pathname) || !page.body.includes('https://github.com/mx-space')) return false;
  // Mix Space's friends page renders the published links from its same-site public API.
  const endpoint = new URL('/api/v3/links/all', page.url);
  const data = await loadPage(endpoint.href, friendHost(page.url.href), 'json', signal)
    .catch(() => { throw new UnavailableProbe('未能读取对方的公开友链接口'); });
  let payload: unknown;
  try {
    payload = JSON.parse(data.body);
  } catch {
    throw new UnavailableProbe('公开友链接口返回了无法读取的数据');
  }
  return hasMixSpaceBacklink(payload, ownUrl);
}

export type FriendCheckResult = ({ ok: true; backlink?: string }
  | { ok: false; note: string; fault?: 'unreachable' | 'backlink'; unavailable?: boolean }) & { checkedUrl?: string };
export const friendCheckModes = ['backlink', 'availability'] as const;
export type FriendCheckMode = (typeof friendCheckModes)[number];

export async function checkFriendLink(link: Pick<FriendLink, 'url' | 'backlink' | 'placement' | 'group'>, ownUrl: string, mode: FriendCheckMode = 'backlink'): Promise<FriendCheckResult> {
  const signal = AbortSignal.timeout(12_000);
  let fault: 'unreachable' | 'backlink' = 'unreachable';
  try {
    const host = friendHost(link.url);
    if (host === friendHost(ownUrl)) return { ok: false, note: '不能申请本站友链', fault };
    const onlyAvailability = mode === 'availability' || (link.group && link.group !== '友情链接' && !link.backlink);
    if (onlyAvailability) {
      const home = await loadPage(link.url, host, 'none', signal);
      return { ok: true, checkedUrl: home.url.href };
    }
    if (!link.backlink) {
      const home = await loadPage(link.url, host, 'html', signal);
      fault = 'backlink';
      if (link.placement === 'home' && (home.url.pathname !== '/' || home.url.search)) {
        return { ok: false, note: '对方首页跳转到了内页', fault };
      }
      if (await findBacklink(home, ownUrl, signal)) return { ok: true, backlink: home.url.href.split('#')[0] };
      if (link.placement === 'home') return { ok: false, note: '在对方首页未找到本站反链', fault };
      let checkedUrl: string | undefined;
      let unreadable = false;
      for (const candidate of findFriendPages(home.body, home.url)) {
        try {
          const page = await loadPage(candidate, host, 'html', signal);
          if (await findBacklink(page, ownUrl, signal)) return { ok: true, backlink: page.url.href.split('#')[0] };
          checkedUrl = page.url.href;
        } catch {
          unreadable = true;
        }
      }
      return checkedUrl && !unreadable ? { ok: false, note: '本次检查未找到本站反链', fault, checkedUrl }
        : { ok: false, note: '尚未定位到可完整读取的对方友链页', unavailable: true, checkedUrl };
    }
    fault = 'backlink';
    if (!validBacklink({ ...link, backlink: link.backlink })) return { ok: false, note: '互链页面与申请位置不符', fault };
    const page = await loadPage(link.backlink, host, 'html', signal);
    if (link.placement === 'home' && (page.url.pathname !== '/' || page.url.search)) {
      return { ok: false, note: '对方首页跳转到了内页', fault };
    }
    if (!await findBacklink(page, ownUrl, signal)) return { ok: false, note: '本次检查未找到本站反链', fault, checkedUrl: page.url.href };
    return { ok: true, checkedUrl: page.url.href };
  } catch (error) {
    return { ok: false, note: error instanceof Error ? error.message : '检查失败', fault, unavailable: error instanceof UnavailableProbe };
  }
}
