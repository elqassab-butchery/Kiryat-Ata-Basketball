import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { Child, DashboardResponse } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { ChildSwitcher } from '../components/ChildSwitcher';
import { PracticeList } from '../components/PracticeList';
import { Empty, ErrorNote, Loading } from '../components/ui';

const RANGES = [7, 14, 30, 60];

export function SchedulePage() {
  const { t } = useTranslation();
  const { pick, slotLabel, dayName } = useLocalized();
  const [childId, setChildId] = useState<string | null>(null);
  const [days, setDays] = useState(30);
  const [view, setView] = useState<'upcoming' | 'weekly'>('upcoming');

  const dashboard = useQuery({
    queryKey: ['schedule', childId, days],
    queryFn: () => api.get<DashboardResponse>('/me/dashboard', { childId: childId ?? undefined, days }),
  });

  const children = useQuery({
    queryKey: ['children'],
    queryFn: () => api.get<Child[]>('/children'),
  });

  // The weekly view is derived from the groups themselves, not the expanded
  // occurrences, so it shows the standing schedule rather than exceptions.
  const weekly = useMemo(() => {
    const rows: {
      groupId: string;
      groupName: string;
      color: string;
      dayOfWeek: number;
      label: string;
      location: string;
    }[] = [];

    const seen = new Set<string>();

    for (const child of dashboard.data?.children ?? []) {
      for (const enrollment of child.enrollments ?? []) {
        if (enrollment.status === 'CANCELLED') continue;

        for (const slot of enrollment.group?.practices ?? []) {
          if (seen.has(slot.id)) continue;
          seen.add(slot.id);

          rows.push({
            groupId: enrollment.groupId,
            groupName: pick(enrollment.group, 'name'),
            color: enrollment.group?.color ?? 'var(--brand)',
            dayOfWeek: slot.dayOfWeek,
            label: slotLabel(slot),
            location: pick(slot, 'location'),
          });
        }
      }
    }

    return rows.sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.label.localeCompare(b.label));
  }, [dashboard.data, pick, slotLabel]);

  if (dashboard.isLoading && !dashboard.data) return <Loading />;

  return (
    <Page
      title={t('schedule.title')}
      subtitle={t('schedule.subtitle')}
      actions={
        <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ width: 'auto' }}>
          {RANGES.map((range) => (
            <option key={range} value={range}>
              {range} {t('common.days')}
            </option>
          ))}
        </select>
      }
    >
      {dashboard.isError ? <ErrorNote error={dashboard.error} /> : null}

      {children.data && children.data.length > 1 ? (
        <div style={{ marginBottom: 16 }}>
          <ChildSwitcher children={children.data} selectedId={childId} onSelect={setChildId} />
        </div>
      ) : null}

      <div className="tabs">
        <button type="button" className={`tab${view === 'upcoming' ? ' active' : ''}`} onClick={() => setView('upcoming')}>
          {t('schedule.upcoming')}
        </button>
        <button type="button" className={`tab${view === 'weekly' ? ' active' : ''}`} onClick={() => setView('weekly')}>
          {t('schedule.weekly')}
        </button>
      </div>

      {view === 'upcoming' ? (
        <PracticeList practices={dashboard.data?.practices ?? []} />
      ) : weekly.length === 0 ? (
        <div className="card">
          <Empty icon="📅" title={t('schedule.noPractices')} />
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('admin.groups.day')}</th>
                <th>{t('common.time')}</th>
                <th>{t('admin.changes.group')}</th>
                <th>{t('common.location')}</th>
              </tr>
            </thead>
            <tbody>
              {weekly.map((row, index) => (
                <tr key={`${row.groupId}-${index}`}>
                  <td className="strong">{dayName(row.dayOfWeek)}</td>
                  <td className="num">{row.label.split(' ').slice(1).join(' ')}</td>
                  <td>
                    <div className="row" style={{ gap: 7 }}>
                      <span className="dot" style={{ background: row.color }} />
                      {row.groupName}
                    </div>
                  </td>
                  <td className="muted">{row.location}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
