import type { ReactNode } from 'react';

/*
 * The finance-screen pieces, shared by every admin screen that shows money
 * over time: bars a month (a pale track for what was expected, a solid fill
 * for what came in), and a ring for one share.
 */

export interface BarItem {
  key: string;
  label: string;
  /// What came in — the solid part.
  value: number;
  /// What was expected — the pale track behind it (optional).
  target?: number;
  title: string;
}

export function MonthlyBars({
  title,
  hint,
  aside,
  items,
  current,
  legend,
}: {
  title: string;
  hint?: string;
  aside?: ReactNode;
  items: BarItem[];
  current?: string;
  legend?: ReactNode;
}) {
  const max = Math.max(1, ...items.map((i) => Math.max(i.value, i.target ?? 0)));
  return (
    <div className="card fin-bars-card">
      <div className="row-between" style={{ alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <div className="card-title">{title}</div>
          {hint ? (
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              {hint}
            </p>
          ) : null}
        </div>
        {aside ? <span className="small muted num">{aside}</span> : null}
      </div>
      {legend ? <div className="row small muted" style={{ gap: 14, marginTop: 8 }}>{legend}</div> : null}
      <div className="fin-bars" role="img" aria-label={title} style={{ gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))` }}>
        {items.map((item) => (
          <div key={item.key} className={`fin-bar${item.key === current ? ' is-current' : ''}`} title={item.title}>
            <div className="fin-bar-track">
              {item.target !== undefined ? (
                <div className="fin-bar-target" style={{ height: `${(item.target / max) * 100}%` }}>
                  <div className="fin-bar-fill" style={{ height: `${item.target > 0 ? Math.min(100, (item.value / item.target) * 100) : 0}%` }} />
                </div>
              ) : (
                <div className="fin-bar-fill" style={{ height: `${(item.value / max) * 100}%` }} />
              )}
            </div>
            <span className="fin-bar-label">{item.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/// One share as a ring, with the number in the middle.
export function Donut({ share, color = 'var(--s-600)', size = 132 }: { share: number; color?: string; size?: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, share));
  return (
    <div className="fin-donut">
      <svg viewBox="0 0 100 100" width={size} height={size} role="img" aria-label={`${pct}%`}>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--n-200)" strokeWidth="12" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <span className="fin-donut-n num">{pct}%</span>
    </div>
  );
}

/// A ring in its own card, with two figures under it.
export function DonutCard({
  title,
  hint,
  share,
  first,
  second,
}: {
  title: string;
  hint?: string;
  share: number;
  first: { label: string; value: string };
  second: { label: string; value: string };
}) {
  return (
    <div className="card fin-donut-card">
      <div className="card-title">{title}</div>
      {hint ? (
        <p className="small muted" style={{ margin: '2px 0 10px' }}>
          {hint}
        </p>
      ) : null}
      <Donut share={share} />
      <div className="fin-donut-legend">
        <div>
          <span className="dot" style={{ background: 'var(--s-600)' }} aria-hidden /> {first.label}
          <div className="strong num">{first.value}</div>
        </div>
        <div>
          <span className="dot" style={{ background: 'var(--n-200)' }} aria-hidden /> {second.label}
          <div className="strong num">{second.value}</div>
        </div>
      </div>
    </div>
  );
}
