import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import type { AdminStats, SeasonMoney } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { Badge, Empty, ErrorNote, Loading, ProgressBar, Stat } from '../../components/ui';
import { BirthdayAlert } from '../../components/BirthdayAlert';
import { YearlyComparisonChart } from '../../components/YearlyComparisonChart';
import { DonutCard, MonthlyBars } from '../../components/FinCharts';
import { DrillLink, DrillModal, DrillStat, type Drill } from './ClubDrill';
import { useSport } from '../../hooks/useSport';
import type { ClubOverview } from '../../api/types';

export const MONTHS_HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

/**
 * The sport admin's first screen. Every figure is clickable: people and money
 * open the rows behind them (the same drill-downs as the club screen, limited
 * to this sport by the server); teams and the books switch to their tab.
 */
export function AdminOverview({ go }: { go?: (sub: string) => void } = {}) {
  const { t } = useTranslation();
  const { pick, money, date } = useLocalized();
  const months = MONTHS_HE;
  const now = new Date();
  const thisMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const stats = useQuery({ queryKey: ['admin-stats'], queryFn: () => api.get<AdminStats>('/admin/stats') });
  const { sport } = useSport();
  /// The drill-down trail: last is on screen, the rest are "back".
  const [trail, setTrail] = useState<Drill[]>([]);
  // This sport's rows only (the server forces it for a sport admin anyway; the
  // super admin looking at one sport's overview gets the same).
  const open = (d: Drill) => setTrail([{ ...d, sportId: d.sportId ?? sport?.id } as Drill]);
  const goTo = (sub: string) => go?.(sub);
  // The drill tables only need the sport's name and icon from the club picture.
  const drillData = { sports: sport ? [{ sport }] : [] } as unknown as ClubOverview;

  const seasonMoney = useQuery({ queryKey: ['admin-stats-seasons'], queryFn: () => api.get<SeasonMoney[]>('/admin/stats/seasons') });

  if (stats.isLoading) return <Loading />;
  if (stats.isError) return <ErrorNote error={stats.error} />;

  const data = stats.data!;

  if (!data.season) {
    return (
      <div className="card">
        <Empty icon="📅" title={t('errors.no_active_season')} />
      </div>
    );
  }

  return (
    <div className="stack">
      <BirthdayAlert apiBase="/admin" />

      <div className="card card-tight">
        <div className="row-between">
          <div>
            <span className="stat-label">{t('admin.season.current')}</span>
            <div className="strong">{pick(data.season, 'name')}</div>
          </div>
          <div className="small muted num">
            {date(data.season.startDate)} – {date(data.season.endDate)}
          </div>
        </div>
      </div>

      <p className="small muted" style={{ margin: 0 }}>
        {t('admin.club.drill.tip')}
      </p>

      <div className="grid grid-3">
        <DrillStat icon="👨‍👩‍👧" label={t('admin.stats.parents')} value={data.totals.parents} onClick={() => open({ kind: 'families' })} />
        <DrillStat icon="🧒" label={t('admin.stats.children')} value={data.totals.children} tone="green" onClick={() => open({ kind: 'players' })} />
        <DrillStat icon="👥" label={t('admin.stats.groups')} value={data.totals.groups} onClick={() => goTo('groups')} />
      </div>

      <div className="grid grid-4">
        <DrillStat icon="💰" label={t('admin.stats.billed')} value={money(data.money.billed)} onClick={() => goTo('finance')} />
        <DrillStat icon="✅" label={t('admin.stats.collected')} value={money(data.money.collected)} tone="green" onClick={() => goTo('finance')} />
        <DrillStat icon="⏳" label={t('admin.stats.outstanding')} value={money(data.money.outstanding)} onClick={() => open({ kind: 'players', owing: true })} />
        <DrillStat
          icon="⚠️"
          label={t('admin.stats.overdue')}
          value={data.money.overdueInstallments}
          tone={data.money.overdueInstallments > 0 ? 'danger' : 'green'}
          onClick={() => open({ kind: 'overdue' })}
        />
      </div>

      {/* Straight to the rest of the sport's day-to-day. */}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => open({ kind: 'coaches' })}>🧑‍🏫 {t('admin.club.coaches')}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => open({ kind: 'pending' })}>📝 {t('admin.tabs.registrations')}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo('events')}>🏆 {t('admin.tabs.events')}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo('homework')}>📚 {t('homework.tab')}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo('forms')}>✍️ {t('admin.tabs.forms')}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => goTo('staff')}>👔 {t('admin.tabs.staff')}</button>
      </div>

      {/* Collected against expected, month by month, beside the season's share collected. */}
      <div className="fin-charts">
        <MonthlyBars
          title={t('admin.stats.monthlyChart')}
          hint={t('admin.stats.monthlyChartHint')}
          current={thisMonthKey}
          legend={
            <>
              <span className="row" style={{ gap: 6 }}>
                <span className="dot" style={{ background: 'var(--o-100)' }} aria-hidden /> {t('admin.stats.expected')}
              </span>
              <span className="row" style={{ gap: 6 }}>
                <span className="dot" style={{ background: 'var(--o-300)' }} aria-hidden /> {t('admin.stats.collected')}
              </span>
            </>
          }
          items={data.monthly.map((m) => {
            const [y, mm] = m.month.split('-').map(Number);
            return {
              key: m.month,
              label: months[mm - 1].slice(0, 3),
              value: m.collected,
              target: m.expected,
              title: `${months[mm - 1]} ${y}: ${money(m.collected)} / ${money(m.expected)}`,
            };
          })}
        />
        <DonutCard
          title={t('admin.stats.collectionRate')}
          hint={pick(data.season, 'name')}
          share={data.money.collectionRate}
          first={{ label: t('admin.stats.collected'), value: money(data.money.collected) }}
          second={{ label: t('admin.stats.outstanding'), value: money(data.money.outstanding) }}
        />
      </div>

      <div className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.stats.yearOverYear')}</span>
        </div>

        {seasonMoney.isLoading ? (
          <Loading />
        ) : seasonMoney.data && seasonMoney.data.length > 0 ? (
          <>
            <YearlyComparisonChart seasons={seasonMoney.data} />
            {seasonMoney.data.some((s) => s.isPlaceholder) ? (
              <p className="muted small" style={{ marginTop: 10 }}>
                {t('admin.stats.demoSeasonNote')}
              </p>
            ) : seasonMoney.data.length < 2 ? (
              <p className="muted small" style={{ marginTop: 10 }}>
                {t('admin.stats.yearOverYearHint')}
              </p>
            ) : null}
          </>
        ) : (
          <Empty icon="📈" title={t('common.noResults')} />
        )}
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)', gap: 18 }}>
        <div className="card">
          <div className="card-head">
            <span className="card-title">{t('admin.stats.fillRate')}</span>
          </div>

          <div className="stack" style={{ gap: 14 }}>
            {data.groups.map((group) => (
              <div key={group.id}>
                <div className="row-between" style={{ marginBottom: 5 }}>
                  <div className="row" style={{ gap: 7 }}>
                    <span className="dot" style={{ background: group.color }} />
                    <DrillLink onClick={() => open({ kind: 'players', teamId: group.id, teamName: pick(group, 'name') })}>
                      <span className="small strong">{pick(group, 'name')} ‹</span>
                    </DrillLink>
                  </div>
                  <span className="small muted num">
                    {group.enrolled}/{group.capacity} · {group.fillRate}%
                  </span>
                </div>
                <ProgressBar value={group.enrolled} max={Math.max(1, group.capacity)} />
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <span className="card-title">{t('admin.stats.recentPayments')}</span>
            <Link to="/admin?view=payments" className="btn btn-ghost btn-sm">
              {t('admin.stats.allReceipts')}
            </Link>
          </div>

          {data.lastReceipt ? (
            <div className="row-between" style={{ marginBottom: 10 }}>
              <span className="small muted">{t('admin.finance.lastReceipt')}</span>
              <Link to={`/admin/receipt/${data.lastReceipt.id}`} target="_blank" className="small strong num">
                {data.lastReceipt.receiptNumber} · {data.lastReceipt.subscription?.child?.firstName}{' '}
                {data.lastReceipt.subscription?.child?.lastName}
              </Link>
            </div>
          ) : null}

          {data.collectedByMethod.length > 0 ? (
            <div className="stack" style={{ gap: 4, marginBottom: 14 }}>
              <span className="small muted">{t('admin.stats.byMethod')}</span>
              {data.collectedByMethod.map((row) => (
                <div key={row.method} className="row-between">
                  <span className="small">{t(`payments.methods.${row.method}`)}</span>
                  <span className="small strong num">{money(row.amount)}</span>
                </div>
              ))}
            </div>
          ) : null}

          {data.recentPayments.length === 0 ? (
            <Empty icon="🧾" title={t('payments.noPayments')} />
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {data.recentPayments.map((payment) => (
                <div key={payment.id} className="row-between">
                  <div>
                    <div className="small strong">
                      {payment.subscription?.child?.firstName} {payment.subscription?.child?.lastName}
                    </div>
                    <div className="small muted num">{date(payment.paidAt)}</div>
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    <div className="num strong">{money(payment.amount, payment.currency)}</div>
                    {/* The club's copy of the receipt, one tap away. */}
                    <Link to={`/admin/receipt/${payment.id}`} target="_blank" className="small num">
                      {payment.receiptNumber ?? t('payments.viewReceipt')}
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {trail.length > 0 ? (
        <DrillModal
          drill={trail[trail.length - 1]}
          data={drillData}
          onClose={() => setTrail([])}
          onDrill={(d) => setTrail((prev) => [...prev, d])}
          onBack={trail.length > 1 ? () => setTrail((prev) => prev.slice(0, -1)) : undefined}
        />
      ) : null}
    </div>
  );
}
