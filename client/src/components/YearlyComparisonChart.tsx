import { useTranslation } from 'react-i18next';
import type { SeasonMoney } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';

/// Rounds up to a clean axis ceiling: 1/2/5/10 x a power of ten.
function niceMax(value: number): number {
  if (value <= 0) return 100;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude;
}

/// A rectangle rounded only at the top — square where it meets the baseline.
function topRoundedRectPath(x: number, y: number, width: number, height: number, radius: number): string {
  const r = Math.min(radius, width / 2, Math.max(height, 0));
  if (height <= 0) return '';
  return `M${x},${y + height} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + width - r},${y} Q${x + width},${y} ${x + width},${y + r} L${x + width},${y + height} Z`;
}

const BILLED_COLOR = 'var(--brand)'; // matches the app's own "expected" tone everywhere else
const COLLECTED_COLOR = 'var(--accent)'; // matches the app's own "collected" tone everywhere else

const BAR_WIDTH = 26;
const BAR_GAP = 6;
const GROUP_WIDTH = 118;
const PLOT_HEIGHT = 190;
const LEFT_MARGIN = 64;
const TOP_MARGIN = 18;
const BOTTOM_MARGIN = 54; // room for the season label plus its collection rate

/**
 * Billed vs collected, one group of two bars per season — the year-over-year
 * trend of the club's books.
 *
 * Seasons the club ran before it kept its books here arrive from the API as
 * placeholders; those are drawn hatched and captioned so nobody mistakes an
 * illustration for a recorded figure. They disappear on their own once the
 * real season is entered.
 */
export function YearlyComparisonChart({ seasons }: { seasons: SeasonMoney[] }) {
  const { t } = useTranslation();
  const { money } = useLocalized();

  if (seasons.length === 0) return null;

  const maxValue = niceMax(Math.max(...seasons.flatMap((s) => [s.billed, s.collected]), 1));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxValue * f));

  const width = LEFT_MARGIN + GROUP_WIDTH * seasons.length;
  const height = TOP_MARGIN + PLOT_HEIGHT + BOTTOM_MARGIN;
  const baselineY = TOP_MARGIN + PLOT_HEIGHT;

  const barHeight = (value: number) => (maxValue > 0 ? (value / maxValue) * PLOT_HEIGHT : 0);

  const pairWidth = BAR_WIDTH * 2 + BAR_GAP;
  const hasPlaceholders = seasons.some((s) => s.isPlaceholder);

  return (
    <div>
      {/* Legend — the dependable identity channel for two series; color is never the only cue. */}
      <div className="row" style={{ gap: 16, marginBottom: 10, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 6 }}>
          <span className="dot" style={{ background: BILLED_COLOR }} />
          <span className="small muted">{t('admin.stats.billed')}</span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <span className="dot" style={{ background: COLLECTED_COLOR }} />
          <span className="small muted">{t('admin.stats.collected')}</span>
        </div>
        {hasPlaceholders ? (
          <div className="row" style={{ gap: 6 }}>
            <span
              className="dot"
              style={{
                borderRadius: 2,
                border: '1px solid var(--ink-3)',
                background:
                  'repeating-linear-gradient(45deg, var(--ink-3) 0 1px, transparent 1px 4px)',
              }}
            />
            <span className="small muted">{t('admin.stats.demoSeason')}</span>
          </div>
        ) : null}
      </div>

      <div dir="ltr" style={{ overflowX: 'auto' }}>
        <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', maxWidth: width, height: 'auto', display: 'block' }} role="img" aria-label={t('admin.stats.yearOverYear')}>
          <defs>
            {/* Hatch fills mark an illustrative season without inventing a new hue. */}
            <pattern id="season-hatch-billed" width={6} height={6} patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width={6} height={6} fill="var(--brand-tint)" />
              <line x1={0} y1={0} x2={0} y2={6} stroke={BILLED_COLOR} strokeWidth={2.5} />
            </pattern>
            <pattern id="season-hatch-collected" width={6} height={6} patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
              <rect width={6} height={6} fill="var(--accent-tint)" />
              <line x1={0} y1={0} x2={0} y2={6} stroke={COLLECTED_COLOR} strokeWidth={2.5} />
            </pattern>
          </defs>

          {/* Gridlines — hairline, recessive, one step off the surface. */}
          {ticks.map((tick) => {
            const y = baselineY - barHeight(tick);
            return (
              <g key={tick}>
                <line x1={LEFT_MARGIN} x2={width} y1={y} y2={y} stroke="var(--line)" strokeWidth={1} />
                <text x={LEFT_MARGIN - 8} y={y} textAnchor="end" dominantBaseline="middle" fontSize={10} fill="var(--ink-3)">
                  {money(tick)}
                </text>
              </g>
            );
          })}

          {seasons.map((season, i) => {
            const groupX = LEFT_MARGIN + i * GROUP_WIDTH;
            const offset = (GROUP_WIDTH - pairWidth) / 2;
            const billedX = groupX + offset;
            const collectedX = billedX + BAR_WIDTH + BAR_GAP;

            const billedH = barHeight(season.billed);
            const collectedH = barHeight(season.collected);

            const demo = Boolean(season.isPlaceholder);
            const rate = season.billed > 0 ? Math.round((season.collected / season.billed) * 100) : null;

            return (
              <g key={season.seasonId}>
                <path
                  d={topRoundedRectPath(billedX, baselineY - billedH, BAR_WIDTH, billedH, 4)}
                  fill={demo ? 'url(#season-hatch-billed)' : BILLED_COLOR}
                  stroke={demo ? BILLED_COLOR : 'none'}
                  strokeWidth={demo ? 1 : 0}
                />
                <path
                  d={topRoundedRectPath(collectedX, baselineY - collectedH, BAR_WIDTH, collectedH, 4)}
                  fill={demo ? 'url(#season-hatch-collected)' : COLLECTED_COLOR}
                  stroke={demo ? COLLECTED_COLOR : 'none'}
                  strokeWidth={demo ? 1 : 0}
                />

                {/* Direct labels — few enough bars that labeling every one stays legible. */}
                <text
                  x={billedX + BAR_WIDTH / 2}
                  y={baselineY - billedH - 6}
                  textAnchor="middle"
                  fontSize={10}
                  fill={demo ? 'var(--ink-3)' : 'var(--ink-2)'}
                >
                  {money(season.billed)}
                </text>
                <text
                  x={collectedX + BAR_WIDTH / 2}
                  y={baselineY - collectedH - 6}
                  textAnchor="middle"
                  fontSize={10}
                  fill={demo ? 'var(--ink-3)' : 'var(--ink-2)'}
                >
                  {money(season.collected)}
                </text>

                {/* Season year, then the one number that makes seasons comparable. */}
                <text
                  x={groupX + GROUP_WIDTH / 2}
                  y={baselineY + 20}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill={demo ? 'var(--ink-2)' : 'var(--ink)'}
                >
                  {season.nameHe}
                </text>
                <text x={groupX + GROUP_WIDTH / 2} y={baselineY + 35} textAnchor="middle" fontSize={9.5} fill="var(--ink-3)">
                  {demo ? t('admin.stats.demoSeason') : rate === null ? '—' : `${rate}%`}
                </text>
                {season.isActive ? (
                  <text x={groupX + GROUP_WIDTH / 2} y={baselineY + 48} textAnchor="middle" fontSize={9} fontWeight={600} fill="var(--brand-ink)">
                    {t('admin.stats.currentSeasonTag')}
                  </text>
                ) : null}
              </g>
            );
          })}

          <line x1={LEFT_MARGIN} x2={width} y1={baselineY} y2={baselineY} stroke="var(--line-2)" strokeWidth={1} />
        </svg>
      </div>
    </div>
  );
}
