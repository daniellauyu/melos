import type { TelemetryRecord } from '../store/telemetry';
import { referrerLabel } from '../utils/telemetry-ua';

export interface DistRow {
  label: string;
  count: number;
  pct: number;
}

export interface TrendBucket {
  key: string;
  short: string;
  primary: number;
  secondary: number;
}

export interface TelemetryOverview {
  visits: number;
  prevVisits: number;
  visitsDeltaPct: number | null;
  visitors: number;
  avgDwellMs: number;
  totalPages: number;
  buckets: TrendBucket[];
  maxBucket: number;
  heat: number[][];
  heatMax: number;
  busiestSlot: string;
  topPages: Array<{ path: string; visits: number; avgDwellMs: number }>;
  geoDist: DistRow[];
  refDist: DistRow[];
  deviceDist: DistRow[];
}

export interface LoginFailIpRow {
  ip: string;
  geo: string;
  count: number;
  accounts: number;
  lastAt: string;
  hot: boolean;
}

export interface LoginReport {
  total: number;
  okCount: number;
  failCount: number;
  uniqueActors: number;
  uniqueFailIps: number;
  daily: TrendBucket[];
  maxDaily: number;
  failIps: LoginFailIpRow[];
  reasons: DistRow[];
}

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const DEVICE_NAMES: Record<string, string> = { desktop: '电脑', mobile: '手机', tablet: '平板' };

function partsInZone(ts: number, timezone: string): { date: string; hour: number; weekday: number } {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  });
  const map: Record<string, string> = {};
  for (const p of fmt.formatToParts(new Date(ts))) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const wdMap: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  return {
    date: `${map.year}-${map.month}-${map.day}`,
    hour: Math.min(23, Math.max(0, Number(map.hour ?? 0))),
    weekday: wdMap[map.weekday ?? 'Mon'] ?? 0,
  };
}

function toDist(counts: Map<string, number>, total: number, limit = 8): DistRow[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, count]) => ({
      label,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }));
}

export function formatDuration(ms: number | undefined): string {
  const n = Math.max(0, Math.round(ms ?? 0));
  if (n === 0) return '0秒';
  if (n < 1000) return '<1秒';
  const sec = Math.round(n / 1000);
  if (sec < 60) return `${sec}秒`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return remSec ? `${min}分${remSec}秒` : `${min}分`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin ? `${hr}小时${remMin}分` : `${hr}小时`;
}

export function buildTelemetryOverview(
  currentRecords: TelemetryRecord[],
  prevRecords: TelemetryRecord[],
  rangeDays: number,
  timezone: string,
  nowMs: number = Date.now(),
): TelemetryOverview {
  const visits = currentRecords.filter((r) => r.kind === 'visit');
  const prevVisits = prevRecords.filter((r) => r.kind === 'visit').length;
  const visitsDeltaPct = prevVisits > 0 ? Math.round(((visits.length - prevVisits) / prevVisits) * 100) : null;

  const visitorSet = new Set<string>();
  let totalDwellMs = 0;
  let totalPages = 0;
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const geoMap = new Map<string, number>();
  const refMap = new Map<string, number>();
  const devMap = new Map<string, number>();
  const pageStats = new Map<string, { visits: number; dwellMs: number }>();

  const hourly = rangeDays <= 1;
  const bucketMap = new Map<string, { primary: number; secondary: number; visitors: Set<string> }>();
  const buckets: TrendBucket[] = [];
  if (hourly) {
    for (let h = 0; h < 24; h++) {
      const key = String(h).padStart(2, '0');
      bucketMap.set(key, { primary: 0, secondary: 0, visitors: new Set() });
      buckets.push({ key, short: `${key}时`, primary: 0, secondary: 0 });
    }
  } else {
    for (let i = rangeDays - 1; i >= 0; i--) {
      const { date } = partsInZone(nowMs - i * 86_400_000, timezone);
      if (!bucketMap.has(date)) {
        bucketMap.set(date, { primary: 0, secondary: 0, visitors: new Set() });
        buckets.push({ key: date, short: date.slice(5), primary: 0, secondary: 0 });
      }
    }
  }

  for (const r of visits) {
    const visitorKey = r.vid || r.ip || r.sid || r.at;
    visitorSet.add(visitorKey);
    const dwell = r.dwellMs ?? 0;
    totalDwellMs += dwell;
    totalPages += r.pageCount ?? 1;

    const ts = Date.parse(r.at);
    if (Number.isFinite(ts)) {
      const { date, hour, weekday } = partsInZone(ts, timezone);
      heat[weekday]![hour]! += 1;
      const bKey = hourly ? String(hour).padStart(2, '0') : date;
      const b = bucketMap.get(bKey);
      if (b) {
        b.primary += 1;
        b.visitors.add(visitorKey);
      }
    }

    const geoLabel = r.geo || '未知地区';
    geoMap.set(geoLabel, (geoMap.get(geoLabel) ?? 0) + 1);

    const ref = referrerLabel(r.ref ?? '');
    refMap.set(ref, (refMap.get(ref) ?? 0) + 1);

    const devLabel = `${DEVICE_NAMES[r.device ?? 'desktop'] ?? '电脑'} · ${r.browser || '其他'}`;
    devMap.set(devLabel, (devMap.get(devLabel) ?? 0) + 1);

    if (r.pages && Object.keys(r.pages).length > 0) {
      for (const [p, ms] of Object.entries(r.pages)) {
        const prev = pageStats.get(p) ?? { visits: 0, dwellMs: 0 };
        prev.visits += 1;
        prev.dwellMs += ms;
        pageStats.set(p, prev);
      }
    } else if (r.entry) {
      const prev = pageStats.get(r.entry) ?? { visits: 0, dwellMs: 0 };
      prev.visits += 1;
      prev.dwellMs += dwell;
      pageStats.set(r.entry, prev);
    }
  }

  let maxBucket = 0;
  for (const b of buckets) {
    const stat = bucketMap.get(b.key);
    if (stat) {
      b.primary = stat.primary;
      b.secondary = stat.visitors.size;
      if (b.primary > maxBucket) maxBucket = b.primary;
    }
  }

  let heatMax = 0;
  let bestDay = 0;
  let bestHour = 0;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const v = heat[d]![h]!;
      if (v > heatMax) {
        heatMax = v;
        bestDay = d;
        bestHour = h;
      }
    }
  }
  const busiestSlot = heatMax > 0 ? `${WEEKDAYS[bestDay]} ${String(bestHour).padStart(2, '0')}:00` : '暂无数据';

  const topPages = [...pageStats.entries()]
    .sort((a, b) => b[1].visits - a[1].visits || b[1].dwellMs - a[1].dwellMs)
    .slice(0, 10)
    .map(([path, s]) => ({
      path,
      visits: s.visits,
      avgDwellMs: s.visits > 0 ? Math.round(s.dwellMs / s.visits) : 0,
    }));

  return {
    visits: visits.length,
    prevVisits,
    visitsDeltaPct,
    visitors: visitorSet.size,
    avgDwellMs: visits.length > 0 ? Math.round(totalDwellMs / visits.length) : 0,
    totalPages,
    buckets,
    maxBucket,
    heat,
    heatMax,
    busiestSlot,
    topPages,
    geoDist: toDist(geoMap, visits.length),
    refDist: toDist(refMap, visits.length),
    deviceDist: toDist(devMap, visits.length),
  };
}

export function buildLoginReport(
  records: TelemetryRecord[],
  rangeDays: number,
  timezone: string,
  nowMs: number = Date.now(),
): LoginReport {
  const logins = records.filter((r) => r.kind === 'login');
  let okCount = 0;
  let failCount = 0;
  const actors = new Set<string>();
  const failByIp = new Map<string, { geo: string; count: number; accounts: Set<string>; lastAt: string }>();
  const reasonMap = new Map<string, number>();

  const dailyMap = new Map<string, { ok: number; fail: number }>();
  const daily: TrendBucket[] = [];
  const days = Math.max(1, Math.min(rangeDays, 180));
  for (let i = days - 1; i >= 0; i--) {
    const { date } = partsInZone(nowMs - i * 86_400_000, timezone);
    if (!dailyMap.has(date)) {
      dailyMap.set(date, { ok: 0, fail: 0 });
      daily.push({ key: date, short: date.slice(5), primary: 0, secondary: 0 });
    }
  }

  for (const r of logins) {
    const ok = r.via === 'login-ok';
    if (ok) okCount += 1;
    else failCount += 1;
    if (r.actor) actors.add(r.actor);

    const reasonLabel = r.reason === 'password+2fa'
      ? '密码 + 两步验证'
      : r.reason === 'password'
        ? '账号密码'
        : r.reason === 'locked'
          ? '触发锁定'
          : r.reason === 'invalid-credentials'
            ? '密码或验证码错误'
            : (r.reason || (ok ? '登录成功' : '登录失败'));
    reasonMap.set(reasonLabel, (reasonMap.get(reasonLabel) ?? 0) + 1);

    const ts = Date.parse(r.at);
    if (Number.isFinite(ts)) {
      const { date } = partsInZone(ts, timezone);
      const bucket = dailyMap.get(date);
      if (bucket) {
        if (ok) bucket.ok += 1;
        else bucket.fail += 1;
      }
    }

    if (!ok && r.ip) {
      const cur = failByIp.get(r.ip) ?? { geo: r.geo || '未知地区', count: 0, accounts: new Set<string>(), lastAt: r.at };
      cur.count += 1;
      if (r.actor) cur.accounts.add(r.actor);
      if (Date.parse(r.at) > Date.parse(cur.lastAt)) cur.lastAt = r.at;
      if (r.geo && cur.geo === '未知地区') cur.geo = r.geo;
      failByIp.set(r.ip, cur);
    }
  }

  let maxDaily = 0;
  for (const b of daily) {
    const stat = dailyMap.get(b.key);
    if (stat) {
      b.primary = stat.ok;
      b.secondary = stat.fail;
      const total = b.primary + b.secondary;
      if (total > maxDaily) maxDaily = total;
    }
  }

  const failIps: LoginFailIpRow[] = [...failByIp.entries()]
    .sort((a, b) => b[1].count - a[1].count || Date.parse(b[1].lastAt) - Date.parse(a[1].lastAt))
    .slice(0, 15)
    .map(([ip, info]) => ({
      ip,
      geo: info.geo,
      count: info.count,
      accounts: info.accounts.size,
      lastAt: info.lastAt,
      hot: info.count >= 5,
    }));

  return {
    total: logins.length,
    okCount,
    failCount,
    uniqueActors: actors.size,
    uniqueFailIps: failByIp.size,
    daily,
    maxDaily,
    failIps,
    reasons: toDist(reasonMap, logins.length),
  };
}

/** 生成带 UTF-8 BOM 与 Excel 公式注入防护的安全 CSV 文本。 */
export function buildSafeCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  const escapeCell = (raw: string | number): string => {
    let text = String(raw ?? '');
    if (/^[=+\-@\t\r]/u.test(text)) text = "'" + text;
    if (/[",\r\n]/u.test(text)) return `"${text.replaceAll('"', '""')}"`;
    return text;
  };
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
