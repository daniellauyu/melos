import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_APPEARANCE, DEFAULT_ASIDE_SETTINGS, sharedAppearanceSchema, sharedLayoutSchema,
  siteForTheme, themeOptionsSchema, type SiteConfig } from '../schema';
import { matchesField, type NumericField } from '../schema/source-theme';
import { fieldValue } from './fields';

type Theme = SiteConfig['theme'];

export function themeTransfer(theme: Theme, fields: NumericField[]) {
  const schema = z.strictObject({
    version: z.literal(1), theme: z.literal(theme),
    appearance: sharedAppearanceSchema.strict(),
    layout: sharedLayoutSchema.strict(),
    fields: z.strictObject(Object.fromEntries(fields.map(field => [
      field.key, z.number().refine(value => matchesField(field, value), field.label + '超出范围或步长无效'),
    ]))),
  });

  function snapshot(current: SiteConfig, reset = false) {
    const site = siteForTheme(current, theme);
    return {
      version: 1, theme,
      appearance: sharedAppearanceSchema.parse(reset ? DEFAULT_APPEARANCE : site.appearance),
      layout: sharedLayoutSchema.parse(reset ? DEFAULT_ASIDE_SETTINGS : site.aside),
      fields: Object.fromEntries(fields.map(f => [f.key, reset ? f.default : fieldValue(f, site.fields)])),
    };
  }

  function revision(current: SiteConfig) {
    return createHash('sha256').update(JSON.stringify(snapshot(current))).digest('hex');
  }

  function apply(current: SiteConfig, expected: string, input: unknown) {
    if (revision(current) !== expected) throw new Error('外观设置已变更，请刷新后重试。');
    const data = schema.parse(input);
    // Missing keys must not implicitly reset settings through schema defaults.
    for (const key of ['appearance', 'layout'] as const) {
      const source = (input as Record<typeof key, object>)[key];
      if (Object.keys(data[key]).some(name => !Object.hasOwn(source, name))) throw new Error('配置字段不完整。');
    }
    const site = siteForTheme(current, theme);
    const options = themeOptionsSchema.parse({
      ...current.themeOptions[theme],
      appearance: { ...site.appearance, ...data.appearance },
      aside: { ...site.aside, ...data.layout },
      fields: { ...site.fields, ...data.fields },
    });
    return { themeOptions: { ...current.themeOptions, [theme]: options } };
  }

  return { snapshot, revision, apply };
}
