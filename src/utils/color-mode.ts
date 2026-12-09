export type ColorModePreference = 'auto' | 'light' | 'dark';
export type EffectiveColorMode = 'light' | 'dark';

/** 规范化来自 localStorage 或站点默认配置的主题模式偏好。 */
export function normalizeColorMode(
  saved: string | null | undefined,
  siteDefault: string | null | undefined = 'auto',
): ColorModePreference {
  if (saved === 'auto' || saved === 'light' || saved === 'dark') return saved;
  if (siteDefault === 'light' || siteDefault === 'dark') return siteDefault;
  return 'auto';
}

/** 根据用户偏好与系统深色模式状态计算实际生效的日间/夜间模式。 */
export function resolveColorMode(pref: ColorModePreference, systemDark: boolean): EffectiveColorMode {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  return systemDark ? 'dark' : 'light';
}

/** 生成主题切换按钮的无障碍提示文案。 */
export function describeColorMode(pref: ColorModePreference, effective: EffectiveColorMode): string {
  if (pref === 'auto') {
    return `外观模式：跟随系统（当前${effective === 'dark' ? '夜间' : '日间'}）`;
  }
  return pref === 'dark' ? '外观模式：夜间模式' : '外观模式：日间模式';
}
