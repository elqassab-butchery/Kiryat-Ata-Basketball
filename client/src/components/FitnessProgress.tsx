import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { FitnessEntry, FitnessTest } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { FitnessChart } from './FitnessChart';
import { Empty } from './ui';
import {
  METRICS,
  PERFORMANCE,
  ageOn,
  changeOf,
  daysSinceLast,
  formatDelta,
  formatMetric,
  overallTrend,
  seriesOf,
  sinceFirst,
} from '../lib/fitness';

const RETEST_DAYS = 90;

/**
 * One player's measurements: where they stand, how each metric moved since
 * the previous test, a chart per metric, and the full history.
 *
 * The same view for every audience — the family's tab, the player's own
 * page, and the staff's player window (which passes `actions` to edit and
 * delete a test).
 */
export function FitnessProgress({
  entry,
  showName = true,
  actions,
}: {
  entry: FitnessEntry;
  showName?: boolean;
  actions?: (test: FitnessTest) => ReactNode;
}) {
  const { t } = useTranslation();
  const { date } = useLocalized();
  const { child, tests } = entry;

  const age = ageOn(child.birthDate, new Date());
  const since = daysSinceLast(tests);
  const last = tests.at(-1);
  const nextDue = last ? new Date(new Date(last.measuredAt).getTime() + RETEST_DAYS * 86_400_000) : null;
  const due = since !== null && since >= RETEST_DAYS;

  const performance = PERFORMANCE.map((m) => changeOf(tests, m)).filter((c) => c.trend !== 'neutral');
  const improved = performance.filter((c) => c.trend === 'better').length;

  return (
    <div className="fitness-progress">
      <div className="fitness-head">
        {showName ? (
          <div className="fitness-who">
            {child.photoUrl ? <img className="fitness-avatar" src={child.photoUrl} alt="" /> : <span className="fitness-avatar is-empty">🏀</span>}
            <div>
              <div className="fitness-name">
                {child.firstName} {child.lastName}
              </div>
              <div className="small muted">{age !== null ? t('fitness.ageYears', { age: Math.floor(age) }) : null}</div>
            </div>
          </div>
        ) : null}
        <div className="fitness-facts">
          <span className="fitness-fact">
            <span className="muted">{t('fitness.tests')}</span> <strong className="num">{tests.length}</strong>
          </span>
          <span className="fitness-fact">
            <span className="muted">{t('fitness.lastTest')}</span> <strong className="num">{last ? date(last.measuredAt) : '—'}</strong>
          </span>
          {nextDue ? (
            <span className={`fitness-fact${due ? ' is-due' : ''}`}>
              <span className="muted">{due ? t('fitness.dueNow') : t('fitness.nextTest')}</span>{' '}
              {due ? null : <strong className="num">{date(nextDue)}</strong>}
            </span>
          ) : null}
        </div>
      </div>

      {tests.length === 0 ? (
        <div className="card">
          <Empty icon="📈" title={t('fitness.noTests')} />
        </div>
      ) : (
        <>
          {performance.length > 0 ? (
            <div className={`fitness-highlight${improved === performance.length ? ' is-all' : improved === 0 ? ' is-none' : ''}`}>
              <span className="fitness-highlight-icon" aria-hidden>
                {improved === performance.length ? '🚀' : improved === 0 ? '💪' : '📈'}
              </span>
              <span>
                {improved === 0
                  ? t('fitness.highlightNone')
                  : t('fitness.highlight', { improved, total: performance.length })}
              </span>
            </div>
          ) : null}

          <div className="fitness-grid">
            {METRICS.map((metric) => {
              const points = seriesOf(tests, metric.key);
              if (points.length === 0) return null;
              const change = changeOf(tests, metric.key);
              const overall = sinceFirst(tests, metric.key);
              return (
                <div className="card fitness-card" key={metric.key}>
                  <div className="fitness-card-top">
                    <div>
                      <div className="fitness-card-label">
                        <span aria-hidden>{metric.icon}</span> {t(`fitness.metrics.${metric.key}`)}
                      </div>
                      <div className="fitness-card-value">
                        <span className="num">{formatMetric(metric.key, change.latest)}</span>
                        <span className="fitness-unit">{t(`fitness.units.${metric.key}`)}</span>
                      </div>
                    </div>
                    {change.delta !== null ? (
                      <span className={`fitness-delta is-${change.trend}`} title={t('fitness.sincePrevious')}>
                        {/* The arrow follows the number; the colour says whether that is good. */}
                        {change.delta > 0 ? '▲' : change.delta < 0 ? '▼' : '•'}{' '}
                        <span className="num ltr">{formatDelta(metric.key, change.delta)}</span>
                      </span>
                    ) : null}
                  </div>
                  <FitnessChart metric={metric.key} points={points} trend={overallTrend(tests, metric.key)} />
                  {overall !== null ? (
                    <div className="small muted fitness-card-foot">
                      {t('fitness.sinceFirst')}{' '}
                      <span className="num ltr">
                        {overall > 0 ? '+' : overall < 0 ? '−' : ''}
                        {Math.abs(overall).toFixed(1)}%
                      </span>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="card" style={{ padding: 0 }}>
            <div className="card-title" style={{ padding: '14px 16px 4px' }}>
              {t('fitness.history')}
            </div>
            <div className="table-wrap">
              <table className="table fitness-table">
                <thead>
                  <tr>
                    <th>{t('fitness.date')}</th>
                    <th>{t('fitness.age')}</th>
                    {METRICS.map((m) => (
                      <th key={m.key}>
                        {t(`fitness.metricsShort.${m.key}`)}
                        <div className="fitness-th-unit">{t(`fitness.units.${m.key}`)}</div>
                      </th>
                    ))}
                    {actions ? <th aria-label={t('common.edit')} /> : null}
                  </tr>
                </thead>
                <tbody>
                  {[...tests].reverse().map((test) => {
                    const testAge = ageOn(child.birthDate, test.measuredAt);
                    return (
                      <tr key={test.id}>
                        <td className="num">{date(test.measuredAt)}</td>
                        <td className="num">{testAge !== null ? testAge.toFixed(1) : '—'}</td>
                        {METRICS.map((m) => (
                          <td key={m.key} className="num">
                            {formatMetric(m.key, test[m.key])}
                          </td>
                        ))}
                        {actions ? <td className="fitness-row-actions">{actions(test)}</td> : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
