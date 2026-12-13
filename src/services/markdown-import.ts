import { postMetadataSchema, postTemplateSchema, type PostMetadata, type PostTemplate } from '../schema/post-settings';
import YAML from 'yaml';
import MarkdownIt from 'markdown-it';
import { contentCommentModeSchema, seoMetaSchema, triStateSchema, type SeoMeta, httpUrlSchema, slugSchema, timeSchema, type ContentCommentMode, type TriState } from '../schema';

export const MARKDOWN_IMPORT_LIMIT = 1024 * 1024;
export interface ImportedMarkdown {
  title: string;
  seo?: SeoMeta;
  metadata?: PostMetadata;
  template?: PostTemplate;
  banner?: TriState;
  copyright?: TriState;
  pinned?: boolean;
  slug: string;
  description: string;
  categories: string[];
  tags: string[];
  cover: string;
  aliases: string[];
  publishedAt: string;
  toc: TriState;
  comments: ContentCommentMode;
  body: string;
  warnings: string[];
}

const parser = new MarkdownIt({ html: false });
const asText = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const list = (value: unknown) => Array.isArray(value) ? value.map(asText).filter(Boolean)
  : asText(value).split(/[,，]/u).map((part) => part.trim()).filter(Boolean);
const preference = (value: unknown): TriState =>
  value === true || value === 'true' ? 'show' : value === false || value === 'false' ? 'hide' : 'auto';

function readFrontmatter(text: string, warnings: string[]): { meta: Record<string, unknown>; body: string } {
  const normalized = text.replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0] !== '---') return { meta: {}, body: normalized };
  const fence = lines.findIndex((line, index) => index > 0 && (line === '---' || line === '...'));
  if (fence < 0) throw new Error('找不到 Frontmatter 的结束分隔符。');
  const yaml = lines.slice(1, fence).join('\n');
  const options = { schema: 'core', maxAliasCount: 0 };
  let data: unknown;
  try {
    data = YAML.parse(yaml, options);
  } catch (error) {
    if (!(error instanceof YAML.YAMLParseError) || error.code !== 'TAB_AS_INDENT') throw error;
    const normalizedYaml = yaml.replace(/^[ \t]+(?=-\s)/gm, () => '  ');
    data = YAML.parse(normalizedYaml, options);
    warnings.push('已将 Frontmatter 列表的 Tab 缩进转换为空格。');
  }
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) {
    throw new Error('Frontmatter 必须是 YAML 键值对象。');
  }
  return { meta: (data ?? {}) as Record<string, unknown>, body: lines.slice(fence + 1).join('\n').replace(/^\n+/, '') };
}

export function importDate(value: unknown, timezone: string): string {
  const source = asText(value).replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T');
  const withOffset = source.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  if (timeSchema.safeParse(withOffset).success && Number.isFinite(Date.parse(withOffset))) return withOffset;
  const local = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::(\d{2}))?)?$/.exec(source);
  if (!local) return '';
  const target = `${local[1]}T${local[2] ?? '00:00'}:${local[3] ?? '00'}`;
  const utc = Date.parse(`${target}Z`);
  if (!Number.isFinite(utc)) return '';
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const localString = (stamp: number) => formatter.format(stamp).replace(' ', 'T');
  const offsets = new Set([-36, 0, 36].map((hours) => {
    const sample = utc + hours * 3_600_000;
    return Date.parse(`${localString(sample)}Z`) - sample;
  }));
  const matches = [...offsets].map((offset) => utc - offset).filter((stamp) => localString(stamp) === target);
  return matches.length === 1 ? new Date(matches[0]!).toISOString() : '';
}

function rewriteLinks(body: string, resolve: (name: string) => string | undefined, warnings: string[]) {
  const protectedLines = new Set<number>();
  for (const token of parser.parse(body, {})) {
    if (token.map && ['fence', 'code_block', 'html_block'].includes(token.type)) {
      for (let line = token.map[0]; line < token.map[1]; line++) protectedLines.add(line);
    }
  }
  const unresolved = new Set<string>();
  const attachments = new Set<string>();
  const rewritten = body.split('\n').map((line, index) => protectedLines.has(index) ? line :
    line.replace(/(`+)[^`]*\1|!\[\[([^\]]+)\]\]|\[\[([^\]]+)\]\]|!\[[^\]]*\]\(([^)]+)\)/gu,
      (match, code: string | undefined, embed: string | undefined, wiki: string | undefined, image: string | undefined) => {
        if (code) return match;
        if (embed || (image && !/^https?:\/\//i.test(image))) attachments.add(embed ?? image!);
        if (!wiki) return match;
        const [name, label] = wiki.split('|', 2);
        const href = name && !name.includes('#') ? resolve(name.trim().replace(/\.md$/i, '')) : undefined;
        if (!href) {
          unresolved.add(wiki);
          return match;
        }
        const caption = (label?.trim() || name!).replace(/[\\[\]]/g, '\\$&');
        return `[${caption}](${href})`;
      })).join('\n');
  if (unresolved.size) warnings.push(`未转换的 Obsidian 链接（${unresolved.size} 处）：${[...unresolved].slice(0, 5).join('、')}`);
  if (attachments.size) warnings.push(`以下本地附件需要换成图床地址：${[...attachments].slice(0, 5).join('、')}`);
  return rewritten;
}

export function parseMarkdownImport(
  source: string,
  filename: string,
  timezone: string,
  resolve: (name: string) => string | undefined = () => undefined,
  now = Date.now(),
): ImportedMarkdown {
  const warnings: string[] = [];
  const { meta, body } = readFrontmatter(source, warnings);
  const basename = filename.replace(/.*[/\\]/u, '').replace(/\.md$/i, '');
  const title = asText(meta.title) || /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || basename || '未命名文章';
  const rawSlug = asText(meta.slug) || asText(meta.urlAlias);
  const basenameSlug = slugSchema.safeParse(basename);
  const slug = rawSlug ? (slugSchema.safeParse(rawSlug).success ? rawSlug : '') : basenameSlug.success ? basename : '';
  if (rawSlug && !slug) warnings.push(`原 slug 不符合 Melos 规则：${rawSlug}`);
  const aliases: string[] = [];
  for (const raw of new Set([...list(meta.alias), ...list(meta.aliases)])) {
    const candidate = raw.replace(/^\//, '').replace(/\/$/, '');
    if (slugSchema.safeParse(candidate).success && aliases.length < 20) aliases.push(candidate);
    else warnings.push(`需手动处理历史地址：${raw}`);
  }
  const date = meta.publishedAt ?? meta.date ?? meta.createTime;
  let publishedAt = importDate(date, timezone);
  if (!publishedAt || Date.parse(publishedAt) > now) {
    warnings.push(date == null ? '源文件未提供发布日期。留空后将在首次发布时使用当前时间。' : '源文件日期无效、存在歧义或尚未到达。请确认发布日期。');
    publishedAt = '';
  }
  const sourceCover = asText(meta.cover) || asText(meta.thumbnail);
  const cover = httpUrlSchema.safeParse(sourceCover).success ? sourceCover : '';
  if (sourceCover && !cover) warnings.push('封面需要使用 HTTP 或 HTTPS 地址。');
  const terms = (value: unknown, name: string) => {
    const distinct = [...new Set(list(value))];
    const safe = distinct.filter((term) => term.length <= 40);
    if (distinct.length !== safe.length) warnings.push(`${name}有超长条目，已保留符合要求的部分。`);
    return safe;
  };
  const optional = <T>(key: string, schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }) => {
    if (meta[key] === undefined) return undefined;
    const result = schema.safeParse(meta[key]);
    if (result.success) return result.data;
    warnings.push(`已跳过无效的 ${key} 设置。`);
  };
  const nextBody = rewriteLinks(body, resolve, warnings);
  return {
    title: title.slice(0, 200), slug, description: (asText(meta.description) || asText(meta.excerpt)).slice(0, 300),
    categories: terms(meta.categories ?? meta.category, '分类'), tags: terms(meta.tags, '标签'),
    cover, aliases, publishedAt, toc: triStateSchema.catch(preference(meta.toc)).parse(meta.toc),
    seo: optional('seo', seoMetaSchema), template: optional('template', postTemplateSchema),
    metadata: optional('metadata', postMetadataSchema), banner: optional('banner', triStateSchema),
    copyright: optional('copyright', triStateSchema), pinned: typeof meta.pinned === 'boolean' ? meta.pinned : undefined,
    comments: contentCommentModeSchema.catch(preference(meta.comments)).parse(meta.comments), body: nextBody, warnings,
  };
}
