import type { Direction, Trend, TrendBucket, TrendUnit } from './report';
import { formatDuration } from './timer';
import { readPref } from './prefs';

// Words and labels shared by the Trends views (Reports → Trends).

/**
 * Each unit: how many buckets, and its words. Days show each day's total (the last 7
 * days); weeks and months show the average per day (over days with data).
 */
export const UNITS: Record<TrendUnit, { count: number; word: string; label: string; current: string; perDay: boolean }> = {
  day: { count: 7, word: 'day', label: 'Days', current: 'today', perDay: false },
  week: { count: 12, word: 'week', label: 'Weeks', current: 'this week', perDay: true },
  month: { count: 12, word: 'month', label: 'Months', current: 'this month', perDay: true },
};
export const loadUnit = (): TrendUnit => {
  const v = readPref('trends.unit');
  return v === 'day' || v === 'month' ? v : 'week';
};

export const dur = (ms: number) => formatDuration(ms, false);
export const arrow = (t: Trend) =>
  t.direction === null || t.current === null || t.usual === null
    ? ''
    : t.direction === 'same'
      ? '≈ usual'
      : `${t.direction === 'up' ? '↑' : '↓'} ${dur(Math.abs(t.current - t.usual))}`;
export const sign = (d: Direction | null) => (d === 'up' ? '↑' : d === 'down' ? '↓' : d === 'same' ? '≈' : '');
export const monthShort = (t: number) => new Date(t).toLocaleDateString([], { month: 'short' });
export const weekdayShort = (t: number) => new Date(t).toLocaleDateString([], { weekday: 'short' });
/** "1h 15m/day · ↑ 20m" (weeks/months) or "1h 15m today · ↑ 20m" (days). */
export const summary = (t: Trend, unit: TrendUnit) =>
  [t.current === null ? null : `${dur(t.current)}${UNITS[unit].perDay ? '/day' : ' today'}`, arrow(t)].filter(Boolean).join(' · ');

/** Name of bucket `i` under the detail chart (some are left out to keep them readable). */
export function xLabel(buckets: TrendBucket[], i: number, unit: TrendUnit) {
  const last = i === buckets.length - 1;
  const t = buckets[i].range.start;
  if (unit === 'day') return last ? 'Today' : weekdayShort(t);
  if (unit === 'week') return last ? 'This wk' : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' });
  return last ? 'This mo' : monthShort(t);
}

/** "Thursday, 19 November", "Week of 28 September", "September 2026". */
export function bucketName(b: TrendBucket, unit: TrendUnit) {
  const t = b.range.start;
  if (unit === 'day') return new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  if (unit === 'week') return `Week of ${new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long' })}`;
  return new Date(t).toLocaleDateString([], { month: 'long', year: 'numeric' });
}
