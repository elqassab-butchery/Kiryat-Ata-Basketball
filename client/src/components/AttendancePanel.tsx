import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { PracticeOccurrence } from '../api/types';
import { useLocalized, daysUntil } from '../hooks/useLocalized';
import { useAuth } from '../context/AuthContext';
import { AttendanceSession } from './AttendanceSession';
import { Badge, Empty, ErrorNote, Loading, Modal, ProgressBar, Stat } from './ui';

const MONTHS_HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

interface HistoryEntry {
  date: string;
  present: number;
  absent: number;
}

/// A day in the record: either one that was marked, or a practice that happened
/// and never was.
interface RecordRow {
  date: string;
  present: number;
  absent: number;
  marked: boolean;
}

/// Fallback if the session config has not loaded yet. The server owns the real
/// number and refuses anything older regardless of what the button says.
const DEFAULT_EDIT_DAYS = 31;

/// `days` before today, as a yyyy-MM-dd key in local time.
function dayKeyBefore(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/// yyyy-MM-dd in local time — toISOString would shift across the date line.
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface SummaryResponse {
  items: {
    child: { id: string; firstName: string; lastName: string };
    present: number;
    absent: number;
    total: number;
    rate: number;
  }[];
  overallRate: number;
  sessionsRecorded: number;
}

type SubView = 'upcoming' | 'history' | 'summary';

/**
 * Taking attendance for a team.
 *
 * Two lists and one dialog. "Upcoming" holds the practice days still waiting to
 * be marked; "record" holds the ones already done. Picking either opens the
 * roster in a dialog rather than unfolding it at the foot of the page, which
 * is what made this awkward before: on a phone the coach tapped a day, then had
 * to scroll past the whole list to reach the children.
 *
 * A day is in "upcoming" from the moment it is scheduled until it is over, and
 * joins the record as soon as it is marked — so today, once taken, sits in
 * both: still to hand where the coach was working, and filed where it belongs.
 *
 * The record holds the last month of practices and stays editable across all of
 * them. It lists days that were never marked as well as days that were, because
 * an unmarked practice leaves no attendance row and would otherwise be
 * invisible — which is the very session a coach goes looking for. Older than the
 * window and a day is read-only: the register has settled.
 */
export function AttendancePanel({ apiBase, groupId }: { apiBase: '/admin' | '/coach'; groupId: string }) {
  const { t } = useTranslation();
  const { dayName, date: fmtDate } = useLocalized();
  const queryClient = useQueryClient();
  const months = MONTHS_HE;

  const { config } = useAuth();
  const editDays = config?.attendanceEditDays ?? DEFAULT_EDIT_DAYS;

  const [subView, setSubView] = useState<SubView>('upcoming');
  const [open, setOpen] = useState<{ date: string; editable: boolean; future: boolean } | null>(null);

  const schedule = useQuery({
    queryKey: ['attendance-schedule', apiBase, groupId, editDays],
    // `back` reaches into the past far enough to cover the editable window, so
    // a practice nobody marked still has a row to open.
    queryFn: () =>
      api.get<PracticeOccurrence[]>(`${apiBase}/schedule`, { groupId, days: 60, back: editDays }),
  });

  const history = useQuery({
    queryKey: ['attendance-history', apiBase, groupId],
    queryFn: () => api.get<HistoryEntry[]>(`${apiBase}/attendance/history`, { groupId }),
  });

  // Only fetched when asked for: it scans a term's worth of rows, and most
  // visits here are to mark today rather than to study the term.
  const summary = useQuery({
    queryKey: ['attendance-summary', apiBase, groupId],
    queryFn: () => api.get<SummaryResponse>(`${apiBase}/attendance/summary`, { groupId }),
    enabled: subView === 'summary',
  });

  const today = todayKey();
  /// Keyed by date so a row can show what was counted, not just that it was.
  const recorded = new Map((history.data ?? []).map((h) => [h.date, h]));

  const oldestEditable = dayKeyBefore(editDays);

  const practices = (schedule.data ?? []).filter((o) => o.status !== 'CANCELLED');

  // The schedule now reaches backwards as well, so "upcoming" has to say what
  // it means rather than taking everything the endpoint returned. Marking today
  // does not remove it: for the rest of that day it belongs here as much as in
  // the record.
  const upcoming = practices.filter((o) => o.date >= today);

  /*
   * The chip is a nudge for today, not a count of the calendar.
   *
   * Only today can be marked, so counting every unmarked day ahead put "26" on
   * the tab — a number that never went down and meant nothing to act on.
   */
  const todayNeedsMarking = upcoming.some((o) => o.date === today) && !recorded.has(today);

  /*
   * The record: every day that was marked, plus every past practice that was
   * not.
   *
   * The unmarked ones matter most. They leave no attendance row, so a history
   * built only from those rows cannot show them — and a session the coach
   * forgot is exactly the one they come here to fix.
   */
  const rows = new Map<string, RecordRow>();

  for (const entry of history.data ?? []) {
    rows.set(entry.date, { date: entry.date, present: entry.present, absent: entry.absent, marked: true });
  }

  for (const occurrence of practices) {
    if (occurrence.date >= today || rows.has(occurrence.date)) continue;
    rows.set(occurrence.date, { date: occurrence.date, present: 0, absent: 0, marked: false });
  }

  // Newest first: the day just marked is the one most likely to need a look.
  const records = [...rows.values()].sort((a, b) => b.date.localeCompare(a.date));

  /// Within the window and not in the future. The server enforces the same rule.
  const isEditable = (date: string) => date >= oldestEditable && date <= today;

  const openDay = (date: string) =>
    setOpen({ date, editable: isEditable(date), future: date > today });

  const afterSave = () => {
    void queryClient.invalidateQueries({ queryKey: ['attendance-history'] });
    void queryClient.invalidateQueries({ queryKey: ['attendance-schedule'] });
    setOpen(null);
    // Deliberately staying on whichever list the coach was using: the day is
    // still there, now carrying its counts.
  };

  if (schedule.isLoading) return <Loading />;
  if (schedule.isError) return <ErrorNote error={schedule.error} />;

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="subtabs">
        <button type="button" className={`subtab${subView === 'upcoming' ? ' active' : ''}`} onClick={() => setSubView('upcoming')}>
          {t('admin.attendance.upcoming')}
          {todayNeedsMarking ? <span className="chip-count">1</span> : null}
        </button>
        <button type="button" className={`subtab${subView === 'history' ? ' active' : ''}`} onClick={() => setSubView('history')}>
          {t('admin.attendance.history')}
        </button>
        <button type="button" className={`subtab${subView === 'summary' ? ' active' : ''}`} onClick={() => setSubView('summary')}>
          {t('admin.attendance.summary')}
        </button>
      </div>

      {subView === 'summary' ? (
        summary.isLoading ? (
          <Loading />
        ) : summary.data && summary.data.items.length > 0 ? (
          <>
            <div className="grid grid-2">
              <Stat
                label={t('admin.attendance.overallRate')}
                value={`${summary.data.overallRate}%`}
                tone={summary.data.overallRate >= 75 ? 'green' : 'danger'}
              />
              <Stat label={t('admin.attendance.sessionsRecorded')} value={summary.data.sessionsRecorded} />
            </div>

            {/* Sorted worst-first by the API — the children drifting away are
                the ones worth seeing before anyone else. */}
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('nav.children')}</th>
                    <th>{t('admin.attendance.present')}</th>
                    <th>{t('admin.attendance.absent')}</th>
                    <th>{t('admin.attendance.rate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.data.items.map((item) => (
                    <tr key={item.child.id}>
                      <td className="strong">
                        {item.child.firstName} {item.child.lastName}
                      </td>
                      <td className="num" style={{ color: 'var(--accent-strong)' }}>
                        {item.present}
                      </td>
                      <td className="num">{item.absent}</td>
                      <td style={{ minWidth: 160 }}>
                        <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                          <div style={{ flex: 1 }}>
                            <ProgressBar value={item.present} max={Math.max(1, item.total)} />
                          </div>
                          <span className="num small strong">{item.rate}%</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="card">
            <Empty icon="📊" title={t('admin.attendance.noRecords')} />
          </div>
        )
      ) : subView === 'upcoming' ? (
        upcoming.length === 0 ? (
          <div className="card">
            <Empty icon="📅" title={t('coach.noUpcomingPractices')} />
          </div>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            {upcoming.map((occ) => {
              const day = new Date(occ.date);
              const isToday = daysUntil(occ.date) === 0;
              const marks = recorded.get(occ.date);

              return (
                <button
                  key={occ.id}
                  type="button"
                  className="practice"
                  style={{
                    width: '100%',
                    textAlign: 'start',
                    font: 'inherit',
                    cursor: 'pointer',
                    borderColor: isToday ? 'var(--brand)' : undefined,
                    background: isToday ? 'var(--brand-tint)' : undefined,
                  }}
                  onClick={() => openDay(occ.date)}
                >
                  <div className="practice-date">
                    <span className="practice-day">{day.getDate()}</span>
                    <span className="practice-month">{months[day.getMonth()]}</span>
                  </div>

                  <div className="practice-body">
                    <div className="practice-title">
                      <span className="dot" style={{ background: occ.groupColor }} />
                      {dayName(occ.dayOfWeek)}
                      {isToday ? <Badge tone="orange">{t('schedule.today')}</Badge> : null}
                      {/* Already counted — show the tally rather than making the
                          coach open it to find out. */}
                      {marks ? (
                        <Badge tone={marks.absent > 0 ? 'danger' : 'green'}>
                          ✓ {marks.present}/{marks.present + marks.absent}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="practice-meta">
                      <span className="num">
                        {occ.startTime}–{occ.endTime}
                      </span>
                    </div>
                  </div>

                  {/* Only today can actually be marked, so only today gets the
                      call to action — worded for whether it has been done. */}
                  {isToday ? (
                    <span className={`btn btn-sm ${marks ? 'btn-ghost' : 'btn-primary'}`}>
                      {marks ? t('common.edit') : t('admin.attendance.takeAttendance')}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )
      ) : records.length === 0 ? (
        <div className="card">
          <Empty icon="🗓️" title={t('admin.attendance.noHistory')} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {records.map((entry) => {
            const editable = isEditable(entry.date);
            const isToday = entry.date === today;

            return (
              <button
                key={entry.date}
                type="button"
                className="practice"
                style={{
                  width: '100%',
                  textAlign: 'start',
                  font: 'inherit',
                  cursor: 'pointer',
                  borderColor: isToday ? 'var(--brand)' : undefined,
                  background: isToday ? 'var(--brand-tint)' : undefined,
                }}
                onClick={() => openDay(entry.date)}
              >
                <div className="practice-body">
                  <div className="practice-title">
                    <span className="num">{fmtDate(entry.date)}</span>
                    {isToday ? <Badge tone="orange">{t('admin.attendance.editableToday')}</Badge> : null}
                    {/* A practice that happened and was never counted. Flagged
                        rather than shown as a session of zero, which is what a
                        plain tally of 0/0 would read as. */}
                    {!entry.marked ? <Badge tone="warning">{t('admin.attendance.notMarked')}</Badge> : null}
                  </div>
                  <div className="practice-meta">
                    {entry.marked ? (
                      <>
                        <Badge tone="green">✓ {entry.present}</Badge>
                        {entry.absent > 0 ? <Badge tone="danger">✕ {entry.absent}</Badge> : null}
                      </>
                    ) : null}
                  </div>
                </div>

                <span className={`btn btn-sm ${!entry.marked && editable ? 'btn-primary' : 'btn-ghost'}`}>
                  {!editable
                    ? t('common.showAll')
                    : entry.marked
                      ? t('common.edit')
                      : t('admin.attendance.takeAttendance')}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* The roster itself, in front of the page rather than below it. */}
      {open ? (
        <Modal
          title={`${dayName(new Date(open.date).getDay())} · ${fmtDate(open.date)}`}
          onClose={() => setOpen(null)}
          wide
        >
          <AttendanceSession
            apiBase={apiBase}
            groupId={groupId}
            date={open.date}
            readOnly={!open.editable}
            future={open.future}
            onSaved={afterSave}
          />
        </Modal>
      ) : null}
    </div>
  );
}
