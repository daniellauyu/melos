import { describe, expect, it } from 'vitest';
import { momentMetaSchema, pageMetaSchema, postMetaSchema, siteSchema } from '../src/schema';
import { parseDocument, serializeDocument } from '../src/store/frontmatter';
import { ulid } from '../src/utils/ulid';

const NOW = Date.parse('2026-12-04T10:00:00+08:00');
const base = {
  id: 'post_01JZ8Y3K4M5N6P7Q8R9S0T1V2W',
  title: '标题',
  slug: 'first-post',
  createdAt: '2026-12-04T09:00:00+08:00',
  updatedAt: '2026-12-04T09:00:00+08:00',
  publishedAt: '2026-12-04T09:00:00+08:00',
  draft: false,
};

describe('内容 Schema', () => {
  it('合法文章通过校验', () => {
    expect(() => postMetaSchema(NOW).parse(base)).not.toThrow();
  });
  it('ID 前缀必须与类型一致', () => {
    expect(() => postMetaSchema(NOW).parse({ ...base, id: 'moment_01JZ8Y3K4M5N6P7Q8R9S0T1V2W' })).toThrow();
  });
  it('时间必须带时区', () => {
    expect(() => postMetaSchema(NOW).parse({ ...base, createdAt: '2026-12-04T09:00:00' })).toThrow();
  });
  it('发布内容必须有 publishedAt', () => {
    expect(() => postMetaSchema(NOW).parse({ ...base, publishedAt: null })).toThrow(/publishedAt/);
  });
  it('草稿可以没有 publishedAt', () => {
    expect(() => postMetaSchema(NOW).parse({ ...base, draft: true, publishedAt: null })).not.toThrow();
  });
  it('不允许未来发布时间（V1 无定时发布）', () => {
    expect(() => postMetaSchema(NOW).parse({ ...base, publishedAt: '2027-01-01T00:00:00+08:00' })).toThrow(/定时/);
  });
  it('slug 不能与保留路由冲突（页面）', () => {
    for (const reserved of ['admin', 'browse', 'comments', 'theme-assets']) {
      expect(() => pageMetaSchema(NOW).parse({
        id: 'page_01JZ8Y5P1Q2R3S4T5V6W7X8Y9Z', title: 'x', slug: reserved,
        createdAt: base.createdAt, updatedAt: base.updatedAt, publishedAt: base.publishedAt, draft: false,
      })).toThrow(/保留/);
    }
  });
  it('动态无需标题', () => {
    expect(() => momentMetaSchema(NOW).parse({
      id: 'moment_01JZ8Y4A1B2C3D4E5F6G7H8J9K',
      createdAt: base.createdAt, updatedAt: base.updatedAt, publishedAt: base.publishedAt, draft: false,
    })).not.toThrow();
  });
  it('图片仅允许 http/https', () => {
    expect(() => postMetaSchema(NOW).parse({ ...base, cover: 'javascript:alert(1)' })).toThrow();
  });
  it('站点模块只接受已实现模块，拒绝未知键', () => {
    const site = { title: 't', url: 'http://localhost:3000', timezone: 'Asia/Shanghai', theme: 'ink', modules: { posts: true, moments: true, pages: true, nonexistent: true } };
    expect(() => siteSchema.parse(site)).toThrow();
  });
  it('无效时区被拒绝', () => {
    expect(() => siteSchema.parse({ title: 't', url: 'http://a.b', timezone: 'Mars/Base', theme: 'ink', modules: {} })).toThrow();
  });
});

describe('Frontmatter 读写', () => {
  it('序列化后可无损解析', () => {
    const text = serializeDocument({ id: 'x', title: '中文 标题: 含冒号', draft: false }, '正文\n\n第二段');
    const parsed = parseDocument(text);
    expect(parsed.meta).toMatchObject({ id: 'x', title: '中文 标题: 含冒号', draft: false });
    expect(parsed.body).toBe('正文\n\n第二段');
  });
  it('缺少分隔符报错', () => {
    expect(() => parseDocument('id: x\n')).toThrow();
  });
});

describe('ULID', () => {
  it('生成 26 位 Crockford Base32 且不含 I L O U', () => {
    const id = ulid(NOW);
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(ulid(NOW).slice(0, 10)).toBe(ulid(NOW).slice(0, 10));
  });
});
