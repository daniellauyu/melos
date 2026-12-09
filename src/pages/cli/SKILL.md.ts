import type { APIRoute } from 'astro';
import { loadCliSkillMarkdown } from '../../services/cli-dist';

export const GET: APIRoute = async ({ url, locals }) => {
  locals.skipAnalytics = true;
  try {
    const text = await loadCliSkillMarkdown();
    const download = url.searchParams.get('download') === '1';
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'no-cache',
        ...(download && { 'Content-Disposition': 'attachment; filename="SKILL.md"' }),
      },
    });
  } catch {
    return new Response('SKILL.md 不可用。', { status: 404 });
  }
};
