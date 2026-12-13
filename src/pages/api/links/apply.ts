import type { APIRoute } from 'astro';
import { ZodError } from 'zod';
import { getRuntime, clientIp } from '../../../services/runtime';
import { formatZodIssue } from '../../../services/api';
import { sectionPath } from '../../../services/permalinks';
import { DuplicateFriendApplication } from '../../../services/friend-links';
import { RepoError } from '../../../store/repo';
import { readCommentForm } from '../../../utils/comment-form';

export const POST: APIRoute = async ({ request, clientAddress, url }) => {
  const rt = await getRuntime();
  const site = rt.repo.site();
  const checking = url.searchParams.get('check') === '1';
  const wantsJson = checking || request.headers.get('accept')?.includes('application/json');
  const headers = { 'Cache-Control': 'no-store' };
  const respond = (status: number, message: string, outcome?: 'approved' | 'pending' | 'duplicate' | 'verified' | 'unverified') => {
    if (wantsJson) return Response.json({ message, status: outcome }, { status, headers });
    const query = new URLSearchParams(status < 400 && outcome ? { applied: outcome } : { applyError: message });
    return new Response(null, { status: 303, headers: { ...headers, Location: `${sectionPath(site, 'links')}?${query}#friend-application` } });
  };
  if (!site.modules.links || !rt.state.isInstalled()) return new Response(null, { status: 404, headers });
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) {
    return respond(415, '请从友情链接页面提交表单。');
  }
  const ip = clientIp(request, clientAddress, rt.trustProxy);
  const limiter = checking ? rt.friendLinks.applicationChecks : rt.friendLinks.applications;
  if (!limiter.take(ip) || !rt.friendLinks.applicationTotal.take('all')) {
    return respond(429, '操作较频繁，请稍后再试。');
  }
  try {
    const form = await readCommentForm(request);
    if (!form) return respond(413, '申请表单大小超出限制。');
    if (checking) {
      const result = await rt.friendLinks.checkApplication(Object.fromEntries(form));
      if (result.ok) return respond(200, '已找到本站反链。提交后可自动通过。', 'verified');
      const message = result.unavailable ? '暂时无法验证反链。' : `${result.note}。`;
      return respond(200, `${message}仍可提交申请，交由人工审核。`, 'unverified');
    }
    const entry = await rt.friendLinks.apply(Object.fromEntries(form));
    if (entry.status === 'approved') return respond(201, '互链验证通过，已发布你的友情链接。', 'approved');
    return respond(202, '申请已进入人工审核，请勿重复提交。', 'pending');
  } catch (error) {
    if (error instanceof ZodError) return respond(422, formatZodIssue(error));
    if (error instanceof DuplicateFriendApplication) return respond(409, error.message, 'duplicate');
    if (error instanceof RepoError) return respond(error.code === 'conflict' ? 409 : 422, error.message);
    return respond(500, checking ? '暂时无法检查反链，仍可提交申请。' : '暂时无法提交申请，请稍后再试。');
  }
};
