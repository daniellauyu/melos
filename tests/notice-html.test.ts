import { describe, expect, it } from 'vitest';
import { renderNoticeHtml } from '../src/utils/notice';

describe('网站公告 HTML 与 Markdown 安全渲染', () => {
  it('正常解析 Halo 风格常用 HTML（链接、图片、加粗、安全内联样式）与 Markdown', () => {
    const html = renderNoticeHtml(
      '<p>欢迎来到 <strong style="color:#fb6c28">慧行说</strong>！<br><a href="https://example.com" target="_blank">访问主页</a><img src="https://img.example.com/badge.png" alt="徽章" width="100"></p>',
    );
    expect(html).toContain('<strong style="color:#fb6c28">慧行说</strong>');
    expect(html).toContain('<br>');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('src="https://img.example.com/badge.png"');
    expect(html).toContain('referrerpolicy="no-referrer"');

    const md = renderNoticeHtml('欢迎阅读 **[最新文章](/posts)**');
    expect(md).toContain('<strong>');
    expect(md).toContain('href="/posts"');

    // 4 空格缩进 HTML + Halo Joe 风格 CSS 变量与阴影应正常保留，不被当成代码块转义
    const indented = renderNoticeHtml(
      '<div style="border-bottom-width:3px;box-shadow:0px 10px 12px -6px var(--theme)">\n\n    <img src="https://img.example.com/a.gif" width="120">\n</div>',
    );
    expect(indented).not.toContain('<pre>');
    expect(indented).toContain('border-bottom-width:3px');
    expect(indented).toContain('box-shadow:0px 10px 12px -6px var(--theme)');
    expect(indented).toContain('<img src="https://img.example.com/a.gif"');
  });

  it('严格拦截 script、iframe、svg、事件属性、javascript: 链接与危险 CSS', () => {
    const dirty = [
      '<script>alert(1)</script>',
      '<iframe src="https://evil.test"></iframe>',
      '<svg onload="alert(2)"></svg>',
      '<a href="javascript:alert(3)" onclick="alert(4)">点我</a>',
      '<img src="x" onerror="alert(5)">',
      '<div style="color:#333; background:url(javascript:alert(6)); expression(alert(7))">安全文本</div>',
    ].join('');

    const clean = renderNoticeHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('alert(1)');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('<svg');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('expression(');
    expect(clean).toContain('<div style="color:#333">安全文本</div>');
  });
});
