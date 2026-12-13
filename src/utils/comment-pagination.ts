export function commentPage(raw: string | null, totalPages: number): number {
  const page = Number(raw ?? 1);
  return Number.isSafeInteger(page) ? Math.min(totalPages, Math.max(1, page)) : 1;
}

export function locateComment(
  threads: readonly { entry: { id: string }; replies: readonly { id: string }[] }[],
  id: string,
  threadPageSize: number,
  replyPageSize: number,
) {
  if (!id) return undefined;
  for (const [index, thread] of threads.entries()) {
    const replyIndex = thread.replies.findIndex((reply) => reply.id === id);
    if (thread.entry.id !== id && replyIndex === -1) continue;
    return {
      page: Math.floor(index / threadPageSize) + 1,
      thread: thread.entry.id,
      replyPage: replyIndex < 0 ? 1 : Math.floor(replyIndex / replyPageSize) + 1,
    };
  }
}

export function commentPageLinks(page: number, total: number): (number | 'gap')[] {
  const candidates = new Set([1, page - 1, page, page + 1, total]);
  if (page <= 2) candidates.add(3);
  if (page >= total - 1) candidates.add(total - 2);
  const pages = [...candidates].filter((value) => value >= 1 && value <= total).sort((a, b) => a - b);
  return pages.flatMap((value, i) => {
    const previous = pages[i - 1];
    if (previous === undefined || value - previous === 1) return [value];
    return [value - previous === 2 ? previous + 1 : 'gap', value];
  });
}
