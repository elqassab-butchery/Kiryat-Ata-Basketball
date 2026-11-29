import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api/client';
import type { Grade, PracticeSlot } from '../api/types';
import { useLocalized, initials } from '../hooks/useLocalized';
import { useAuth } from '../context/AuthContext';
import { Alert, Badge, Empty, ErrorNote, Loading, Stat } from './ui';

interface RosterEntry {
  child: { id: string; firstName: string; lastName: string; grade: Grade };
  /// null = never marked before — an editable session treats that as present.
  present: boolean | null;
}

interface SessionResponse {
  group: { id: string; nameAr: string; nameHe: string; color: string };
  slot: PracticeSlot;
  date: string;
  roster: RosterEntry[];
}

/**
 * One practice session's roster.
 *
 * Editable (today, or any day inside the editable window): every child starts
 * checked in — that is the common case — so marking attendance is just tapping
 * the few who did not show up. Opening a past practice that was never marked
 * works the same way, which is how a forgotten session gets filled in.
 *
 * Read-only (a day older than the editable window): the register has settled,
 * so this renders the same list without the ability to touch it.
 *
 * Future: nothing has happened yet, so there is nothing to mark — a short
 * notice instead of an empty roster pretending everyone is "present".
 */
export function AttendanceSession({
  apiBase,
  groupId,
  date,
  readOnly = false,
  future = false,
  onSaved,
}: {
  apiBase: '/admin' | '/coach';
  groupId: string;
  date: string;
  readOnly?: boolean;
  future?: boolean;
  /// Lets the caller react to a save — the panel closes the dialog and moves
  /// the day into the record.
  onSaved?: () => void;
}) {
  const { t } = useTranslation();
  const { grade } = useLocalized();
  const { config } = useAuth();
  const queryClient = useQueryClient();

  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<unknown>(null);

  const session = useQuery({
    queryKey: ['attendance-session', apiBase, groupId, date],
    queryFn: () => api.get<SessionResponse>(`${apiBase}/attendance/session`, { groupId, date }),
    enabled: Boolean(groupId),
    retry: false,
  });

  // Seed local state: a saved mark wins, everything else defaults to present.
  useEffect(() => {
    if (!session.data) return;
    const seeded: Record<string, boolean> = {};
    for (const entry of session.data.roster) seeded[entry.child.id] = entry.present ?? true;
    setMarks(seeded);
  }, [session.data]);

  const save = useMutation({
    mutationFn: () =>
      api.post(`${apiBase}/attendance/session`, {
        groupId,
        practiceSlotId: session.data?.slot.id,
        date,
        marks: Object.entries(marks).map(([childId, present]) => ({ childId, present })),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['attendance-session'] });
      void queryClient.invalidateQueries({ queryKey: ['attendance-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['attendance-history'] });
      onSaved?.();
    },
    onError: (err) => setError(err),
  });

  if (session.isLoading) return <Loading />;

  if (session.isError) {
    // A group with no practice scheduled on this weekday is not a failure —
    // most teams simply do not train every day.
    if (session.error instanceof ApiError && session.error.code === 'group_has_no_practices') {
      return (
        <div className="card">
          <Empty icon="📅" title={t('admin.attendance.noPracticeToday')} />
        </div>
      );
    }
    return <ErrorNote error={session.error} />;
  }

  const roster = session.data?.roster ?? [];
  if (roster.length === 0) {
    return (
      <div className="card">
        <Empty icon="📋" title={t('admin.attendance.noChildren')} />
      </div>
    );
  }

  if (future) {
    return (
      <div className="card">
        <Empty icon="🕒" title={t('admin.attendance.notYetHappened')} />
      </div>
    );
  }

  // Recorded means at least one child has an explicit saved mark — since
  // saving always writes every roster child at once, that implies the whole
  // session was already done.
  const wasRecorded = roster.some((entry) => entry.present !== null);

  if (readOnly && !wasRecorded) {
    return (
      <div className="card">
        <Empty icon="🔒" title={t('admin.attendance.notRecordedThatDay')} />
      </div>
    );
  }

  const presentCount = Object.values(marks).filter(Boolean).length;
  const absentCount = roster.length - presentCount;

  const toggle = (childId: string) => {
    if (readOnly) return;
    setMarks((m) => ({ ...m, [childId]: !m[childId] }));
  };
  const setAll = (present: boolean) => {
    const next: Record<string, boolean> = {};
    for (const entry of roster) next[entry.child.id] = present;
    setMarks(next);
  };

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      {readOnly ? (
        <Alert kind="info">{t('admin.attendance.lockedHint', { days: config?.attendanceEditDays ?? 31 })}</Alert>
      ) : null}

      <div className="grid grid-2">
        <Stat label={t('admin.attendance.present')} value={presentCount} tone="green" />
        <Stat label={t('admin.attendance.absent')} value={absentCount} tone={absentCount > 0 ? 'danger' : undefined} />
      </div>

      {readOnly ? null : (
        <p className="muted small" style={{ margin: 0 }}>
          {t('admin.attendance.tapHint')}
        </p>
      )}

      <div className="stack" style={{ gap: 8 }}>
        {roster.map((entry) => {
          const present = marks[entry.child.id] ?? true;

          return (
            <button
              key={entry.child.id}
              type="button"
              className={`installment${present ? ' paid' : ' overdue'}`}
              style={{ width: '100%', textAlign: 'start', border: 0, cursor: readOnly ? 'default' : 'pointer' }}
              disabled={readOnly}
              onClick={() => toggle(entry.child.id)}
            >
              <span className="avatar">{initials(entry.child.firstName, entry.child.lastName)}</span>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div className={`strong small${present ? '' : ' strike'}`}>
                  {entry.child.firstName} {entry.child.lastName}
                </div>
                <div className="small muted">{grade(entry.child.grade)}</div>
              </div>

              <Badge tone={present ? 'green' : 'danger'}>
                {present ? `✓ ${t('admin.attendance.present')}` : `✕ ${t('admin.attendance.absent')}`}
              </Badge>
            </button>
          );
        })}
      </div>

      {readOnly ? null : (
        <div className="row-between">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAll(false)}>
            {t('admin.attendance.allAbsent')}
          </button>

          <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </button>
        </div>
      )}
    </div>
  );
}
