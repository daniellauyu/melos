import { z } from 'zod';

export const postTemplateSchema = z.enum(['default', 'minimal']);
export const postMetadataSchema = z.array(z.object({
  key: z.string().trim().min(1).max(100).regex(/^[\p{L}\p{N}_.-]+$/u, '元数据键仅允许字母、数字、点、下划线和连字符'),
  value: z.string().max(4096),
  description: z.string().trim().max(200).optional(),
})).superRefine((entries, ctx) => {
  const seen = new Set<string>();
  for (const [index, { key }] of entries.entries()) {
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index, 'key'], message: '元数据键不能重复' });
    seen.add(key);
  }
});

export type PostTemplate = z.infer<typeof postTemplateSchema>;
export type PostMetadata = z.infer<typeof postMetadataSchema>;


interface PostMetadataPreset {
  key: string;
  description: string;
  fallback: string;
  options?: readonly (readonly [value: string, label: string])[];
  hint?: string;
}

const toggleOptions = [['true', '开启（true）'], ['false', '关闭（false）']] as const;
function toggle(key: string, description: string, enabled: boolean): PostMetadataPreset {
  return { key, description, fallback: enabled ? '开启' : '关闭', options: toggleOptions };
}

// 默认值来自 Joe2.0 的预设站点设置或单篇字段回退。
export const joePostFields: readonly PostMetadataPreset[] = [
  toggle('enable_collect_check', '检查文章是否被搜索引擎收录', true),
  toggle('enable_like', '显示点赞按钮', true),
  toggle('enable_aside', '显示文章侧栏', true),
  toggle('enable_read_limit', '启用阅读限制', false),
  toggle('use_raw_content', '使用原始正文', false),
  toggle('enable_passage_tips', '显示文章提示', false),
  toggle('enable_page_meta', '显示文章信息', true),
  { key: 'img_max_width', description: '正文图片最大宽度', fallback: '100%', hint: '输入带单位的宽度，例如 80% 或 720px。清空后跟随默认。' },
  toggle('enable_donate', '显示赞赏入口', false),
  { key: 'img_align', description: '正文图片对齐方式', fallback: '居中（center）', options: [
    ['left', '左对齐（left）'], ['center', '居中（center）'], ['right', '右对齐（right）'],
  ] },
  toggle('enable_toc', '显示文章目录', true),
  toggle('enable_fold_long_code', '自动折叠过长的代码块', false),
  toggle('enable_share', '显示分享按钮', true),
  { key: 'toc_depth', description: '文章目录自动展开层级', fallback: '0（不展开子目录）', options: [
    ['0', '0（不展开子目录）'], ...Array.from({ length: 6 }, (_, i) => [String(i + 1), `展开到第 ${i + 1} 级`] as const),
  ] },
  toggle('enable_katex', '启用 KaTeX 公式渲染', false),
  toggle('enable_comment', '允许评论', true),
  { key: 'code_theme', description: '代码高亮主题', fallback: 'one-dark', options: [
    'one-dark', 'one-light', 'a11y-dark', 'atom-dark', 'base16-ateliersulphurpool.light', 'cb', 'coldark-cold',
    'coldark-dark', 'coy-without-shadows', 'darcula', 'dracula', 'duotone-dark', 'duotone-earth', 'duotone-forest',
    'duotone-light', 'duotone-sea', 'duotone-space', 'ghcolors', 'gruvbox-dark', 'gruvbox-light', 'holi-theme',
    'hopscotch', 'lucario', 'material-dark', 'material-light', 'material-oceanic', 'night-owl', 'nord',
    'pojoaque', 'shades-of-purple', 'solarized-dark-atom', 'synthwave84', 'vs', 'vsc-dark-plus', 'xonokai',
    'z-touch',
  ].map((theme) => [theme, theme]) },
  toggle('enable_copy', '允许复制正文', true),
];
