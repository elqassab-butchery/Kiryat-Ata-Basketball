import type { FitnessMetric, FitnessTest } from '../api/types';

/*
 * The physical-measurement metrics and how to read them.
 *
 * `better` says which way is good: a longer jump and a faster (lower) sprint
 * are improvements; height and weight are just growth, shown without praise
 * or alarm.
 */
export interface MetricInfo {
  key: FitnessMetric;
  icon: string;
  decimals: number;
  better: 'up' | 'down' | 'none';
  /// The sensible step for the input field.
  step: number;
}

export const METRICS: MetricInfo[] = [
  { key: 'heightCm', icon: '📏', decimals: 1, better: 'none', step: 0.5 },
  { key: 'weightKg', icon: '⚖️', decimals: 1, better: 'none', step: 0.1 },
  { key: 'bodyFatPct', icon: '💧', decimals: 1, better: 'down', step: 0.1 },
  { key: 'broadJumpCm', icon: '🦘', decimals: 0, better: 'up', step: 1 },
  { key: 'verticalJumpCm', icon: '⬆️', decimals: 0, better: 'up', step: 1 },
  { key: 'sprintSec', icon: '⚡', decimals: 2, better: 'down', step: 0.01 },
];

export const PERFORMANCE: FitnessMetric[] = ['broadJumpCm', 'verticalJumpCm', 'sprintSec'];

export function metricInfo(key: FitnessMetric): MetricInfo {
  return METRICS.find((m) => m.key === key)!;
}

export function formatMetric(key: FitnessMetric, value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value.toFixed(metricInfo(key).decimals);
}

/// The tests that have this metric, oldest first.
export function seriesOf(tests: FitnessTest[], key: FitnessMetric): { date: string; value: number }[] {
  return tests.filter((t) => typeof t[key] === 'number').map((t) => ({ date: t.measuredAt, value: t[key] as number }));
}

export type Trend = 'better' | 'worse' | 'same' | 'neutral';

/// The change from the previous test that has this metric to the latest one.
export function changeOf(tests: FitnessTest[], key: FitnessMetric): { latest: number | null; delta: number | null; trend: Trend } {
  const series = seriesOf(tests, key);
  const latest = series.at(-1)?.value ?? null;
  const previous = series.at(-2)?.value ?? null;
  if (latest === null || previous === null) return { latest, delta: null, trend: 'neutral' };

  const delta = latest - previous;
  const info = metricInfo(key);
  // Below the last shown digit is no change at all.
  if (Math.abs(delta) < 0.5 * 10 ** -info.decimals) return { latest, delta: 0, trend: 'same' };
  if (info.better === 'none') return { latest, delta, trend: 'neutral' };
  const improved = info.better === 'up' ? delta > 0 : delta < 0;
  return { latest, delta, trend: improved ? 'better' : 'worse' };
}

/// Better or worse over the whole history: the first test against the latest.
export function overallTrend(tests: FitnessTest[], key: FitnessMetric): Trend {
  const series = seriesOf(tests, key);
  const info = metricInfo(key);
  if (series.length < 2 || info.better === 'none') return 'neutral';
  const delta = series.at(-1)!.value - series[0].value;
  if (Math.abs(delta) < 0.5 * 10 ** -info.decimals) return 'same';
  return (info.better === 'up' ? delta > 0 : delta < 0) ? 'better' : 'worse';
}

/// The change over the whole history, as a percentage of the first value.
export function sinceFirst(tests: FitnessTest[], key: FitnessMetric): number | null {
  const series = seriesOf(tests, key);
  if (series.length < 2 || series[0].value === 0) return null;
  return ((series.at(-1)!.value - series[0].value) / series[0].value) * 100;
}

export function formatDelta(key: FitnessMetric, delta: number | null): string {
  if (delta === null) return '';
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  return `${sign}${Math.abs(delta).toFixed(metricInfo(key).decimals)}`;
}

/// Age in years (one decimal) on a given day.
export function ageOn(birthDate: string | null, on: string | Date): number | null {
  if (!birthDate) return null;
  const years = (new Date(on).getTime() - new Date(birthDate).getTime()) / (365.25 * 86_400_000);
  return Math.floor(years * 10) / 10;
}

/// Days since the latest test, or null when there is none.
export function daysSinceLast(tests: FitnessTest[]): number | null {
  const last = tests.at(-1);
  if (!last) return null;
  return Math.floor((Date.now() - new Date(last.measuredAt).getTime()) / 86_400_000);
}

/// Today as yyyy-MM-dd, in local time.
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
