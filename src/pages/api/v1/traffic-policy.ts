import type { APIRoute } from 'astro';
import { trafficPolicyPatchSchema, trafficPolicySchema, type TrafficPolicy } from '../../../schema/traffic-policy';
import { authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { getRuntime } from '../../../services/runtime';
import { normalizeIp } from '../../../services/traffic-policy';
import { etagOf, RepoError } from '../../../store/repo';

function snapshot(policy: TrafficPolicy) {
  const body = {
    public: policy.public,
    login: policy.login,
    api: policy.api,
    crawlers: policy.crawlers,
    allowIps: policy.allowIps,
    blockIps: policy.blockIps ?? [],
  };
  return { body, etag: etagOf(JSON.stringify(body)) };
}

function reply(policy: TrafficPolicy): Response {
  const { body, etag } = snapshot(policy);
  return Response.json(body, { headers: { ETag: etag, 'Cache-Control': 'no-store' } });
}

function ipEntryKey(value: string) {
  return value.includes('/') ? value.trim().toLowerCase() : normalizeIp(value);
}

function dedupe(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const item = raw.trim();
    const key = ipEntryKey(item);
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  return auth.ok ? reply(rt.repo.site().trafficPolicy) : auth.response;
};

export const PATCH: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const body = await readJson(request);
  if (!body.ok) return body.response;
  try {
    const patch = trafficPolicyPatchSchema.parse(body.value);
    const expected = ifMatchOf(request);
    const updated = await rt.repo.updateSite((current) => {
      const prev = current.trafficPolicy;
      if (expected && expected !== snapshot(prev).etag) {
        throw new RepoError('precondition_failed', '访问策略已修改，请重新获取版本。');
      }
      let nextAllow = patch.allowIps ? dedupe(patch.allowIps) : [...prev.allowIps];
      let nextBlock = patch.blockIps ? dedupe(patch.blockIps) : [...(prev.blockIps ?? [])];
      if (patch.addAllowIps?.length) nextAllow = dedupe([...nextAllow, ...patch.addAllowIps]);
      if (patch.removeAllowIps?.length) {
        const drop = new Set(patch.removeAllowIps.map(ipEntryKey));
        nextAllow = nextAllow.filter((v) => !drop.has(ipEntryKey(v)));
      }
      if (patch.addBlockIps?.length) nextBlock = dedupe([...nextBlock, ...patch.addBlockIps]);
      if (patch.removeBlockIps?.length) {
        const drop = new Set(patch.removeBlockIps.map(ipEntryKey));
        nextBlock = nextBlock.filter((v) => !drop.has(ipEntryKey(v)));
      }
      const nextPolicy = trafficPolicySchema.parse({
        public: { ...prev.public, ...patch.public },
        login: { ...prev.login, ...patch.login },
        api: { ...prev.api, ...patch.api },
        crawlers: { ...prev.crawlers, ...patch.crawlers, categories: { ...prev.crawlers.categories, ...patch.crawlers?.categories } },
        allowIps: nextAllow,
        blockIps: nextBlock,
      });
      return { trafficPolicy: nextPolicy };
    });
    rt.trafficGuard.reset();
    return reply(updated.trafficPolicy);
  } catch (error) {
    return mapError(error, requestIdOf(request));
  }
};
