import type { APIRoute } from 'astro';
import { isIP } from 'node:net';
import { z } from 'zod';
import { isValidIpOrCidr, trafficPolicySchema, type TrafficPolicy } from '../../../schema/traffic-policy';
import { authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { getRuntime } from '../../../services/runtime';
import { normalizeIp } from '../../../services/traffic-policy';
import { etagOf, RepoError } from '../../../store/repo';

const ipItem = z.string().trim().refine((value) => isIP(value) !== 0, '须为 IPv4 或 IPv6 地址。');
const blockItem = z.string().trim().refine(isValidIpOrCidr, '须为 IPv4、IPv6 或 IPv4 CIDR 网段。');

const patchSchema = z.strictObject({
  public: trafficPolicySchema.shape.public.optional(),
  login: trafficPolicySchema.shape.login.optional(),
  api: trafficPolicySchema.shape.api.optional(),
  allowIps: z.array(ipItem).max(100).optional(),
  blockIps: z.array(blockItem).max(500).optional(),
  addBlockIps: z.array(blockItem).min(1).max(100).optional(),
  removeBlockIps: z.array(z.string().trim().min(1)).min(1).max(100).optional(),
  addAllowIps: z.array(ipItem).min(1).max(50).optional(),
  removeAllowIps: z.array(z.string().trim().min(1)).min(1).max(50).optional(),
});

function snapshot(policy: TrafficPolicy) {
  const body = {
    public: policy.public,
    login: policy.login,
    api: policy.api,
    allowIps: policy.allowIps,
    blockIps: policy.blockIps ?? [],
  };
  return { body, etag: etagOf(JSON.stringify(body)) };
}

function reply(policy: TrafficPolicy): Response {
  const { body, etag } = snapshot(policy);
  return Response.json(body, { headers: { ETag: etag, 'Cache-Control': 'no-store' } });
}

function dedupe(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const item = raw.trim();
    const key = item.includes('/') ? item.toLowerCase() : normalizeIp(item);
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
    const patch = patchSchema.parse(body.value);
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
        const drop = new Set(patch.removeAllowIps.map((v) => normalizeIp(v)));
        nextAllow = nextAllow.filter((v) => !drop.has(normalizeIp(v)));
      }
      if (patch.addBlockIps?.length) nextBlock = dedupe([...nextBlock, ...patch.addBlockIps]);
      if (patch.removeBlockIps?.length) {
        const drop = new Set(patch.removeBlockIps.map((v) => (v.includes('/') ? v.trim().toLowerCase() : normalizeIp(v))));
        nextBlock = nextBlock.filter((v) => !drop.has(v.includes('/') ? v.trim().toLowerCase() : normalizeIp(v)));
      }
      const nextPolicy = trafficPolicySchema.parse({
        public: patch.public ?? prev.public,
        login: patch.login ?? prev.login,
        api: patch.api ?? prev.api,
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
