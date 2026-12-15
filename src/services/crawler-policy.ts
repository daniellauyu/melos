import { Resolver } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { TrafficPolicy } from '../schema/traffic-policy';
import { normalizeIp } from './traffic-policy';

type CrawlerPolicy = TrafficPolicy['crawlers'];
const profiles = {
  training: /\b(?:GPTBot|ClaudeBot|CCBot|GoogleOther|Amazonbot|meta-externalagent)\b/iu,
  aiSearch: /\b(?:OAI-SearchBot|PerplexityBot|Claude-SearchBot)\b/iu,
  aiUser: /\b(?:ChatGPT-User|Perplexity-User|Claude-User|meta-externalfetcher)\b/iu,
  scraping: /\b(?:Bytespider|AhrefsBot|SemrushBot|DotBot|MJ12bot|PetalBot)\b/iu,
  monitoring: /\b(?:ITDOG|17ce|Boce|Chinaz|UptimeRobot|Pingdom)\b/iu,
  scripts: /\b(?:curl|wget|python-requests|python-urllib|aiohttp|Go-http-client|axios|okhttp|HTTPie)\//iu,
  headless: /\b(?:HeadlessChrome|PhantomJS|Playwright|Puppeteer|Selenium|WebDriver)\b/iu,
  unknown: /compatible;[^)]*\+https?:\/\//iu,
};
const previews = /\b(?:Feedly|Inoreader|NewsBlur|FreshRSS|Miniflux|facebookexternalhit|Twitterbot|LinkedInBot|TelegramBot|Slackbot|Discordbot|WhatsApp)\b/iu;

function hasWeakSignal(request: Request, agent: string): boolean {
  const { headers } = request;
  if (/^(?:fast|slow)$/iu.test(headers.get('checkmode')?.trim() ?? '')) return true;
  if (/\bChrome\/\d+/iu.test(agent) && headers.has('sec-fetch-site')
    && !['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform'].some(name => headers.has(name))) return true;
  if (/(?:Chromium|Chrome|Not[_ :;A-]*Brand)"?\s*;\s*v=/iu.test(agent)) return true;
  const host = URL.parse(headers.get('referer') ?? '')?.hostname;
  return Boolean(host && ['itdog.cn', '17ce.com', 'boce.com', 'chinaz.com'].some(domain => host === domain || host.endsWith('.' + domain)));
}

type Candidate = { mode: 'observe' | 'limit' | 'block'; rule: string };

export function crawlerCandidate(policy: CrawlerPolicy, request: Request, crawler: string | undefined): Candidate | undefined {
  const agent = request.headers.get('user-agent') ?? '';
  const normalized = agent.toLowerCase();
  if (policy.allowUa.some(entry => normalized.includes(entry.toLowerCase())) || previews.test(agent)) return;
  const custom = policy.custom.find(rule => normalized.includes(rule.match.toLowerCase()));
  if (custom) return { mode: custom.mode, rule: 'ua:' + custom.match };
  for (const [category, matcher] of Object.entries(profiles)) {
    if (category === 'unknown' && crawler) continue;
    if (!matcher.test(agent)) continue;
    const mode = policy.categories[category as keyof typeof profiles];
    if (mode && mode !== 'off') return { mode, rule: category };
    if (category !== 'unknown') return;
  }
  if (policy.categories.signals === 'observe' && hasWeakSignal(request, agent)) return { mode: 'observe', rule: 'signals' };
}

const verificationCache = new Map<string, { until: number; result: Promise<boolean> }>();

export function verifiedCrawler(crawler: string | undefined, ip: string): Promise<boolean> {
  const address = normalizeIp(ip);
  const family = isIP(address);
  const suffix = crawler === 'Googlebot' ? '.googlebot.com' : crawler === 'Bingbot' ? '.search.msn.com' : undefined;
  if (!family || !suffix) return Promise.resolve(false);
  const key = suffix + ':' + address;
  const cached = verificationCache.get(key);
  const now = Date.now();
  if (cached && cached.until > now) return cached.result;
  if (verificationCache.size >= 256) verificationCache.delete(verificationCache.keys().next().value!);
  const resolver = new Resolver({ timeout: 500, tries: 1 });
  const result = (async () => {
    const names = await resolver.reverse(address);
    const hostname = names.find(name => name.toLowerCase().replace(/\.$/u, '').endsWith(suffix));
    if (!hostname) return false;
    const addresses = await (family === 4 ? resolver.resolve4(hostname) : resolver.resolve6(hostname));
    return addresses.some(answer => normalizeIp(answer) === address);
  })().catch(() => false);
  verificationCache.set(key, { until: now + 5 * 60_000, result });
  return result;
}
