import type { ThemeOptions } from '../schema';
import { matchesField, type NumericField } from '../schema/source-theme';

export function fieldValue(field: NumericField, values?: Record<string, number>) {
  const value = values?.[field.key];
  return typeof value === 'number' && matchesField(field, value) ? value : field.default;
}

export function parseFields(fields: NumericField[], form: FormData) {
  const values: Record<string, number> = {};
  for (const field of fields) {
    const raw = form.get(field.key);
    if (typeof raw !== 'string' || !raw.trim() || !matchesField(field, Number(raw))) {
      throw new Error(`${field.label}应在 ${field.min} 至 ${field.max} 之间，步长为 ${field.step}`);
    }
    values[field.key] = Number(raw);
  }
  return values;
}

export function mergeThemeSettings(current: ThemeOptions | undefined, patch: ThemeOptions | undefined): ThemeOptions {
  return {
    ...current, ...patch,
    ...(patch?.fields && { fields: { ...current?.fields, ...patch.fields } }),
  };
}
