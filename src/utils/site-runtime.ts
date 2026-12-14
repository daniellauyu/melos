const DAY = 86_400_000;
const padTime = (n: number) => String(n).padStart(2, '0');

export type SiteRuntimePrecision = 'day' | 'second';

function utcDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

export function createSiteRuntimeClock(startDate: string, timezone: string, precision: SiteRuntimePrecision = 'second') {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(startDate)) return null;
  const start = new Date(`${startDate}T00:00:00Z`);
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== startDate) return null;
  const startYear = start.getUTCFullYear();
  const startMonth = start.getUTCMonth() + 1;
  const startDay = start.getUTCDate();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });

  const anniversary = (year: number) => {
    const lastDay = utcDate(year, startMonth + 1, 0).getUTCDate();
    return utcDate(year, startMonth, Math.min(startDay, lastDay)).getTime();
  };

  return (now = new Date()) => {
    const parts = Object.fromEntries(formatter.formatToParts(now).map(({ type, value }) => [type, Number(value)]));
    const { year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0 } = parts;
    const today = utcDate(year, month, day).getTime();
    if (today < start.getTime()) return precision === 'day' ? '0 年 0 天' : '0 年 0 天 00:00:00';
    const anniversaryYear = today >= anniversary(year) ? year : year - 1;
    const years = anniversaryYear - startYear;
    const days = (today - anniversary(anniversaryYear)) / DAY;
    const date = `${years} 年 ${days} 天`;
    return precision === 'day' ? date : `${date} ${padTime(hour)}:${padTime(minute)}:${padTime(second)}`;
  };
}
