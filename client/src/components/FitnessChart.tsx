import { useId } from 'react';
import type { FitnessMetric } from '../api/types';
import { formatMetric, type Trend } from '../lib/fitness';

/**
 * One metric over time: a line through every test, a soft fill under it, and
 * the value printed at each point.
 *
 * Drawn left to right (oldest → newest) even on the Hebrew page — a timeline
 * reads that way in every sports app, and flipping it would make "up and to
 * the right" mean the opposite.
 *
 * Coloured by the overall trend: green for an improvement, red for a decline,
 * navy for growth metrics that are neither.
 */
export function FitnessChart({
  metric,
  points,
  trend,
  height = 150,
}: {
  metric: FitnessMetric;
  points: { date: string; value: number }[];
  trend: Trend;
  height?: number;
}) {
  const gradientId = useId();
  if (points.length === 0) return null;

  const W = 320;
  const H = height;
  const padX = 26;
  const padTop = 24;
  const padBottom = 26;

  const values = points.map((p) => p.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  // A flat line still needs a band to sit in; give every chart some headroom.
  const span = max - min || Math.max(1, Math.abs(max) * 0.05);
  min -= span * 0.25;
  max += span * 0.25;

  const x = (i: number) => (points.length === 1 ? W / 2 : padX + (i * (W - 2 * padX)) / (points.length - 1));
  const y = (v: number) => padTop + ((max - v) / (max - min)) * (H - padTop - padBottom);

  const color = trend === 'better' ? 'var(--s-600)' : trend === 'worse' ? 'var(--danger)' : 'var(--brand)';
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${H - padBottom} L${x(0).toFixed(1)},${H - padBottom} Z`;

  const shortDate = (iso: string) => {
    const d = new Date(iso);
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCFullYear()).slice(2)}`;
  };

  return (
    <svg className="fitness-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* baseline */}
      <line x1={padX - 10} x2={W - padX + 10} y1={H - padBottom} y2={H - padBottom} stroke="var(--line)" strokeWidth="1" />

      {points.length > 1 ? <path d={area} fill={`url(#${gradientId})`} /> : null}
      {points.length > 1 ? (
        <path d={line} fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      ) : null}

      {points.map((p, i) => {
        const last = i === points.length - 1;
        return (
          <g key={p.date}>
            <circle cx={x(i)} cy={y(p.value)} r={last ? 5.5 : 4} fill={last ? color : 'var(--surface)'} stroke={color} strokeWidth="2.2" />
            <text
              x={x(i)}
              y={y(p.value) - 10}
              textAnchor="middle"
              className={`fitness-chart-value${last ? ' is-last' : ''}`}
              fill={last ? color : 'var(--ink-2)'}
            >
              {formatMetric(metric, p.value)}
            </text>
            <text x={x(i)} y={H - 8} textAnchor="middle" className="fitness-chart-date" fill="var(--ink-3)">
              {shortDate(p.date)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
