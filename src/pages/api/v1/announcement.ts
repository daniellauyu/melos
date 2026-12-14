import type { APIRoute } from 'astro';
import type { SiteConfig } from '../../../schema';
import { announcementChange } from '../../../schema/announcement';
import { apiError, authenticate, ifMatchOf, mapError, readJson, requestIdOf } from '../../../services/api';
import { getRuntime } from '../../../services/runtime';
import { etagOf, RepoError } from '../../../store/repo';

function snapshot(site: SiteConfig) {
  const data = { theme: site.theme, published: (site.themeOptions[site.theme]?.notice ?? site.notice) || null, draft: site.noticeDraft ?? null };
  return { data, etag: etagOf(JSON.stringify(data)) };
}

function reply(site: SiteConfig) {
  const { data, etag } = snapshot(site);
  return Response.json(data, { headers: { ETag: etag, 'Cache-Control': 'no-store' } });
}

export const GET: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'read');
  return auth.ok ? reply(rt.repo.site()) : auth.response;
};

export const PATCH: APIRoute = async ({ request, clientAddress }) => {
  const rt = await getRuntime();
  const auth = authenticate(request, rt, clientAddress, 'manage');
  if (!auth.ok) return auth.response;
  const requestId = requestIdOf(request);
  const expected = ifMatchOf(request);
  if (!expected) return apiError('precondition_failed', '请先获取公告的 ETag。', requestId);
  const body = await readJson(request);
  if (!body.ok) return body.response;
  try {
    const change = announcementChange.parse(body.value);
    const site = await rt.repo.updateSite((current) => {
      const original = snapshot(current);
      if (original.etag !== expected) throw new RepoError('precondition_failed', '公告已修改，请重新读取。');
      const themeNotice = (notice: string) => ({
        ...current.themeOptions, [current.theme]: { ...current.themeOptions[current.theme], notice },
      });
      switch (change.action) {
        case 'save': return { noticeDraft: change.text };
        case 'publish':
          if (!current.noticeDraft) throw new RepoError('conflict', '没有可发布的公告草稿。');
          return { themeOptions: themeNotice(current.noticeDraft), noticeDraft: undefined };
        case 'withdraw': return { themeOptions: themeNotice(''), noticeDraft: current.noticeDraft ?? original.data.published ?? undefined };
        case 'delete': return { themeOptions: themeNotice(''), noticeDraft: undefined };
      }
    });
    return reply(site);
  } catch (error) {
    return mapError(error, requestId);
  }
};
