import YAML from 'yaml';

export interface ParsedDocument {
  meta: Record<string, unknown>;
  body: string;
}

const FENCE = '---';

/** 解析 `---` 包裹的 YAML Frontmatter 与正文。 */
export function parseDocument(text: string): ParsedDocument {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.startsWith(`${FENCE}\n`)) {
    throw new Error('缺少 Frontmatter 起始分隔符 ---');
  }
  const end = normalized.indexOf(`\n${FENCE}`, FENCE.length + 1);
  if (end === -1) {
    throw new Error('缺少 Frontmatter 结束分隔符 ---');
  }
  const yamlText = normalized.slice(FENCE.length + 1, end);
  const after = normalized.slice(end + FENCE.length + 1);
  // 去掉 Frontmatter 与正文之间的空行，以及正文末尾空白
  const body = after.replace(/^\n+/, '').replace(/\s+$/, '');
  const parsed: unknown = YAML.parse(yamlText, { schema: 'core' });
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Frontmatter 必须是 YAML 对象');
  }
  return { meta: normalizeDates(parsed as Record<string, unknown>), body };
}

/** 将 YAML 中可能出现的 Date 对象统一为 ISO 字符串。 */
function normalizeDates(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

/** 序列化为 Frontmatter + 正文，字段顺序由传入对象决定。 */
export function serializeDocument(meta: Record<string, unknown>, body: string): string {
  const yaml = YAML.stringify(meta, { lineWidth: 0 }).replace(/\n$/, '');
  const content = body.replace(/\s+$/, '');
  return `${FENCE}\n${yaml}\n${FENCE}\n\n${content}${content ? '\n' : ''}`;
}
