import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mailComment, renderCommentMail, sendCommentMailTest, storeCommentContact } from '../src/services/comment-mail';
import type { Runtime } from '../src/services/runtime';
import { siteSchema } from '../src/schema';
import type { CommentEntry } from '../src/store/comments';

const sendMail = vi.hoisted(() => vi.fn(async (_message: unknown) => ({ accepted: ['test@example.org'] })));
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

const target = 'post_00000000000000000000000001';
const id = 'comment_00000000000000000000000002';
const rootComment = 'comment_00000000000000000000000003';
const nestedComment = 'comment_00000000000000000000000004';
const article = { title: '测试文章', href: '/archives/test.html' };
const message = { id, target, role: 'visitor', status: 'approved', author: '留言者', body: '一条测试评论' } as CommentEntry;
const smtp = { enabled: true, host: 'smtp.example.org', port: 465, secure: true, username: 'sender@example.org', hasPassword: true, password: 'test' };

function runtime(stateDir: string) {
  const site = siteSchema.parse({
    title: '测试站', timezone: 'UTC', url: 'https://example.org',
    modules: { comments: true },
    comment: { notifyAdmin: true, notifyReply: true },
  });
  return {
    paths: { stateDir },
    repo: { site: () => site },
    state: { adminBase: () => undefined, getSmtpPublic: () => smtp, getSmtpConnection: () => smtp },
  } as unknown as Runtime;
}

let stateDir: string;
afterEach(async () => {
  sendMail.mockClear();
  if (stateDir) await rm(stateDir, { force: true, recursive: true });
});

describe('评论邮件', () => {
  it('将访客内容作为文字渲染，HTML 和纯文本共用定位链接', () => {
    const href = 'https://example.org/archives/test.html?ci=one&x=two#one';
    const rendered = renderCommentMail({
      kind: 'new-comment', siteTitle: '博客', targetTitle: '页面', author: '<b>访客</b>',
      body: '<img src=x onerror=alert(1)>\n第二行', href,
    });
    expect(rendered.html).toContain('href="https://example.org/archives/test.html?ci=one&amp;x=two#one"');
    expect(rendered.html).toContain('&lt;img src=x onerror=alert(1)&gt;<br>第二行');
    expect(rendered.html).not.toContain('<img');
    expect(rendered.text).toContain(href);
  });

  it.each(['approved', 'pending'] as const)('新评论 %s 发送正确的定位链接并去重', async (status) => {
    stateDir = await mkdtemp(join(tmpdir(), 'melos-comment-mail-'));
    const rt = runtime(stateDir);
    await mailComment(rt, { ...message, status }, article);
    await mailComment(rt, { ...message, status }, article);
    const url = status === 'approved'
      ? `https://example.org/archives/test.html?ci=${id}#${id}`
      : `https://example.org/admin/comments?status=all&target=${target}&ci=${id}#${id}`;
    expect(sendMail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      to: { name: '', address: smtp.username },
      text: expect.stringContaining(url),
    }));
  });

  it('楼中楼回复发给实际留言者，测试模板只发给指定地址', async () => {
    stateDir = await mkdtemp(join(tmpdir(), 'melos-comment-mail-'));
    const rt = runtime(stateDir);
    await storeCommentContact(rt, rootComment, 'root@example.org');
    await storeCommentContact(rt, nestedComment, 'nested@example.org');
    await mailComment(rt, { ...message, role: 'owner', parent: rootComment, replyToId: nestedComment }, article);
    expect(sendMail).toHaveBeenNthCalledWith(1, expect.objectContaining({
      to: { name: '', address: 'nested@example.org' },
      html: expect.stringContaining('查看这条回复'),
    }));
    for (const kind of ['new-comment', 'owner-reply'] as const) {
      await sendCommentMailTest(rt, { kind, to: 'test@example.org' });
    }
    for (const call of sendMail.mock.calls.slice(1)) {
      expect(call[0]).toMatchObject({
        to: { name: '', address: 'test@example.org' },
        subject: expect.stringContaining('【测试】'),
        html: expect.stringContaining('示例内容'),
      });
    }
  });
});
