import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { DashboardResponse } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useLocalized, daysUntil, initials } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { ChildSwitcher } from '../components/ChildSwitcher';
import { PracticeList } from '../components/PracticeList';
import { LeagueLink } from '../components/LeagueLink';
import { Alert, Badge, Empty, ErrorNote, Loading, ProgressBar, Stat } from '../components/ui';

export function DashboardPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pick, money, date, grade } = useLocalized();
  const [childId, setChildId] = useState<string | null>(null);

  // The whole personal area comes from one request, refiltered server-side
  // whenever the parent switches child.
  const dashboard = useQuery({
    queryKey: ['dashboard', childId],
    queryFn: () => api.get<DashboardResponse>('/me/dashboard', { childId: childId ?? undefined }),
  });

  // The switcher always lists every child, even while a filter is applied.
  const allChildren = useQuery({
    queryKey: ['dashboard', null],
    queryFn: () => api.get<DashboardResponse>('/me/dashboard'),
  });

  if (dashboard.isLoading && !dashboard.data) return <Loading />;
  if (dashboard.isError) {
    return (
      <Page title={t('dashboard.title')}>
        <ErrorNote error={dashboard.error} />
      </Page>
    );
  }

  const data = dashboard.data!;
  const summary = data.summary;
  const children = allChildren.data?.children ?? data.children;

  const nextDueIn = summary.nextDueDate ? daysUntil(summary.nextDueDate) : null;

  return (
    <Page
      title={t('dashboard.title')}
      subtitle={t('dashboard.welcome', { name: user?.fullName ?? '' })}
    >
      {children.length === 0 ? (
        <div className="card">
          <Empty
            icon="👦"
            title={t('children.empty')}
            action={
              <Link to="/app/children" className="btn btn-primary btn-sm">
                {t('children.addTitle')}
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <div style={{ marginBottom: 18 }}>
            <ChildSwitcher children={children} selectedId={childId} onSelect={setChildId} />
          </div>

          {summary.overdueCount > 0 ? (
            <div style={{ marginBottom: 18 }}>
              <Alert kind="warning">
                {t('dashboard.statOverdue')}: {summary.overdueCount}
                {' · '}
                <Link to="/app/payments">{t('dashboard.viewAll')}</Link>
              </Alert>
            </div>
          ) : null}

          <div className="grid grid-4" style={{ marginBottom: 20 }}>
            <Stat label={t('dashboard.statChildren')} value={summary.childrenCount} />
            <Stat label={t('dashboard.statPractices')} value={summary.upcomingPracticeCount} tone="green" />
            <Stat
              label={t('dashboard.statRemaining')}
              value={money(summary.remaining)}
              tone={summary.remaining > 0 ? undefined : 'green'}
              hint={t('dashboard.paidOf', { paid: money(summary.totalPaid), total: money(summary.totalDue) })}
            />
            <Stat
              label={t('dashboard.nextPayment')}
              value={summary.nextDueDate ? date(summary.nextDueDate) : '—'}
              tone={summary.overdueCount > 0 ? 'danger' : undefined}
              hint={
                nextDueIn !== null
                  ? nextDueIn < 0
                    ? t('payments.installmentStatus.OVERDUE')
                    : `${nextDueIn} ${t('common.days')}`
                  : undefined
              }
            />
          </div>

          {summary.totalDue > 0 ? (
            <div className="card" style={{ marginBottom: 20 }}>
              <div className="row-between" style={{ marginBottom: 10 }}>
                <span className="card-title">{t('payments.title')}</span>
                <Link to="/app/payments" className="small">
                  {t('dashboard.viewAll')}
                </Link>
              </div>
              <ProgressBar value={summary.totalPaid} max={summary.totalDue} />
              <div className="row-between small muted" style={{ marginTop: 8 }}>
                <span>
                  {t('payments.paid')}: {money(summary.totalPaid)}
                </span>
                <span>
                  {t('payments.remaining')}: {money(summary.remaining)}
                </span>
              </div>
            </div>
          ) : null}

          <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)', gap: 18 }}>
            <div className="stack">
              <div className="card">
                <div className="card-head">
                  <span className="card-title">{t('dashboard.upcomingPractices')}</span>
                  <Link to="/app/schedule" className="small">
                    {t('dashboard.viewAll')}
                  </Link>
                </div>
                <PracticeList practices={data.practices} limit={6} />
              </div>

              {data.announcements.length > 0 ? (
                <div className="card">
                  <div className="card-head">
                    <span className="card-title">{t('dashboard.announcements')}</span>
                  </div>
                  <div className="stack" style={{ gap: 12 }}>
                    {data.announcements.slice(0, 4).map((item) => (
                      <div key={item.id}>
                        <div className="row" style={{ gap: 6 }}>
                          {item.isPinned ? <Badge tone="orange">★</Badge> : null}
                          <strong>{pick(item, 'title')}</strong>
                          <span className="small muted">{date(item.publishedAt)}</span>
                        </div>
                        <p className="muted small" style={{ margin: '3px 0 0', whiteSpace: 'pre-wrap' }}>
                          {pick(item, 'body')}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="stack">
              <div className="card">
                <div className="card-head">
                  <span className="card-title">{t('nav.children')}</span>
                  <Link to="/app/children" className="small">
                    {t('dashboard.viewAll')}
                  </Link>
                </div>

                <div className="stack" style={{ gap: 12 }}>
                  {data.children.map((child) => {
                    const groups = (child.enrollments ?? []).filter((e) => e.status !== 'CANCELLED');
                    return (
                      <div key={child.id} className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                        <span className="avatar lg">{initials(child.firstName, child.lastName)}</span>
                        <div style={{ minWidth: 0 }}>
                          <strong>
                            {child.firstName} {child.lastName}
                          </strong>
                          <div className="small muted">{grade(child.grade)}</div>
                          <div className="row" style={{ gap: 5, marginTop: 4 }}>
                            {groups.length === 0 ? (
                              <span className="small muted">{t('children.noEnrollment')}</span>
                            ) : (
                              groups.map((enrollment) => (
                                <span key={enrollment.id} className="row" style={{ gap: 6 }}>
                                  <Badge>{pick(enrollment.group, 'name')}</Badge>
                                  <LeagueLink url={enrollment.group?.leagueUrl} />
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {data.recentChanges.length > 0 ? (
                <div className="card">
                  <div className="card-head">
                    <span className="card-title">{t('dashboard.recentChanges')}</span>
                  </div>
                  <div className="stack" style={{ gap: 10 }}>
                    {data.recentChanges.slice(0, 5).map((change) => (
                      <div key={change.id}>
                        <div className="row" style={{ gap: 6 }}>
                          <span className="dot" style={{ background: change.group?.color ?? 'var(--brand)' }} />
                          <Badge tone={change.type === 'CANCELLED' ? 'danger' : 'orange'}>
                            {t(`admin.changes.types.${change.type}`)}
                          </Badge>
                          <span className="small">{date(change.originalDate)}</span>
                        </div>
                        <div className="small muted">{pick(change.group, 'name')}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </>
      )}
    </Page>
  );
}
