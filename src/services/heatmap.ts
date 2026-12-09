import type { StoredItem } from '../store/repo';

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatmapDay {
  date: string;
  future: boolean;
  posts: number;
  moments: number;
  updates: number;
  updateLevel: HeatLevel;
  visits: number;
  visitLevel: HeatLevel;
}

export interface HeatmapWeek {
  monthLabel: string;
  days: HeatmapDay[];
}

export interface ActivityHeatmapData {
  weeks: HeatmapWeek[];
  startDate: string;
  endDate: string;
  updates: {
    total: number;
    posts: number;
    moments: number;
    activeDays: number;
    longestStreak: number;
    max: number;
  };
  visits: {
    total: number;
    activeDays: number;
    max: number;
  } | null;
}

function dayKey(date: Date, timezone: string): string | null {
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC', dateStyle: 'short' }).format(date);
  }
}

function parseUtcDay(isoDay: string): Date {
  const [y, m, d] = isoDay.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

function formatUtcDay(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addUtcDays(date: Date, delta: number): Date {
  return new Date(date.getTime() + delta * 86_400_000);
}

function levelForUpdate(count: number, max: number): HeatLevel {
  if (count <= 0) return 0;
  if (max <= 4) return Math.min(4, count) as HeatLevel;
  const ratio = count / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function levelForVisit(count: number, max: number): HeatLevel {
  if (count <= 0 || max <= 0) return 0;
  const ratio = count / max;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export interface BuildHeatmapInput {
  posts: readonly StoredItem[];
  moments: readonly StoredItem[];
  visits?: Record<string, { total: number }> | null;
  timezone: string;
  weeks?: number;
  now?: Date;
}

/** 聚合最近 N 周（默认 52 周）的博客写作更新与访问热力图数据（严格排除草稿与回收站）。 */
export function buildActivityHeatmap(input: BuildHeatmapInput): ActivityHeatmapData {
  const totalWeeks = Math.min(53, Math.max(12, input.weeks ?? 52));
  const todayStr = dayKey(input.now ?? new Date(), input.timezone) ?? formatUtcDay(new Date());
  const todayUtc = parseUtcDay(todayStr);
  const endWeekday = todayUtc.getUTCDay(); // 0 = Sun ... 6 = Sat
  // 对齐到周日开始的整周网格，最后一列包含今天
  const gridStartUtc = addUtcDays(todayUtc, -((totalWeeks - 1) * 7 + endWeekday));
  const startDate = formatUtcDay(gridStartUtc);

  const postMap = new Map<string, number>();
  const momentMap = new Map<string, number>();

  for (const item of input.posts) {
    if (item.meta.draft || item.meta.trashedAt || !item.meta.publishedAt) continue;
    const key = dayKey(new Date(item.meta.publishedAt), input.timezone);
    if (!key || key < startDate || key > todayStr) continue;
    postMap.set(key, (postMap.get(key) ?? 0) + 1);
  }
  for (const item of input.moments) {
    if (item.meta.draft || item.meta.trashedAt || !item.meta.publishedAt) continue;
    const key = dayKey(new Date(item.meta.publishedAt), input.timezone);
    if (!key || key < startDate || key > todayStr) continue;
    momentMap.set(key, (momentMap.get(key) ?? 0) + 1);
  }

  const visitMap = input.visits ? new Map<string, number>() : null;
  if (input.visits && visitMap) {
    for (const [key, entry] of Object.entries(input.visits)) {
      if (key < startDate || key > todayStr) continue;
      if (entry.total > 0) visitMap.set(key, entry.total);
    }
  }

  // 第一遍扫描计算统计值与最大日活跃度
  let updateTotal = 0;
  let postsTotal = 0;
  let momentsTotal = 0;
  let updateActiveDays = 0;
  let updateMax = 0;
  let currentStreak = 0;
  let longestStreak = 0;

  let visitTotal = 0;
  let visitActiveDays = 0;
  let visitMax = 0;

  const totalCells = totalWeeks * 7;
  for (let i = 0; i < totalCells; i++) {
    const d = formatUtcDay(addUtcDays(gridStartUtc, i));
    if (d > todayStr) continue;
    const p = postMap.get(d) ?? 0;
    const m = momentMap.get(d) ?? 0;
    const u = p + m;
    if (u > 0) {
      updateTotal += u;
      postsTotal += p;
      momentsTotal += m;
      updateActiveDays += 1;
      if (u > updateMax) updateMax = u;
      currentStreak += 1;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
    } else {
      currentStreak = 0;
    }

    if (visitMap) {
      const v = visitMap.get(d) ?? 0;
      if (v > 0) {
        visitTotal += v;
        visitActiveDays += 1;
        if (v > visitMax) visitMax = v;
      }
    }
  }

  // 第二遍生成按周排列的网格与月份标注（在每月 1 日所在列标注，避开最末列防裁切）
  const weeks: HeatmapWeek[] = [];
  let lastLabeledWeek = -3;

  for (let w = 0; w < totalWeeks; w++) {
    const days: HeatmapDay[] = [];
    let monthLabel = '';
    for (let dow = 0; dow < 7; dow++) {
      const cellUtc = addUtcDays(gridStartUtc, w * 7 + dow);
      const date = formatUtcDay(cellUtc);
      const future = date > todayStr;
      const month = cellUtc.getUTCMonth() + 1;
      const isMonthStart = w === 0 ? dow === 0 && cellUtc.getUTCDate() <= 17 : cellUtc.getUTCDate() === 1;
      if (isMonthStart && !monthLabel && w < totalWeeks - 1 && w - lastLabeledWeek >= 2) {
        monthLabel = `${month}月`;
        lastLabeledWeek = w;
      }
      const posts = future ? 0 : postMap.get(date) ?? 0;
      const moments = future ? 0 : momentMap.get(date) ?? 0;
      const updates = posts + moments;
      const visits = !future && visitMap ? visitMap.get(date) ?? 0 : 0;
      days.push({
        date,
        future,
        posts,
        moments,
        updates,
        updateLevel: levelForUpdate(updates, updateMax),
        visits,
        visitLevel: levelForVisit(visits, visitMax),
      });
    }
    weeks.push({ monthLabel, days });
  }

  return {
    weeks,
    startDate,
    endDate: todayStr,
    updates: {
      total: updateTotal,
      posts: postsTotal,
      moments: momentsTotal,
      activeDays: updateActiveDays,
      longestStreak,
      max: updateMax,
    },
    visits: visitMap
      ? {
          total: visitTotal,
          activeDays: visitActiveDays,
          max: visitMax,
        }
      : null,
  };
}
