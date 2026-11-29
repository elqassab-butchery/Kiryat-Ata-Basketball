import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Group, ScheduleChange, ScheduleChangeType } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { HallSelect } from './Halls';
import { Alert, Badge, Empty, ErrorNote, Field, Loading, Modal } from '../../components/ui';

interface ChangeForm {
  groupId: string;
  practiceSlotId: string;
  type: ScheduleChangeType;
  originalDate: string;
  newDate: string;
  newStartTime: string;
  newEndTime: string;
  newLocationAr: string;
  newLocationHe: string;
  reasonAr: string;
  reasonHe: string;
  notify: boolean;
}

const EMPTY: ChangeForm = {
  groupId: '',
  practiceSlotId: '',
  type: 'CANCELLED',
  originalDate: '',
  newDate: '',
  newStartTime: '',
  newEndTime: '',
  newLocationAr: '',
  newLocationHe: '',
  reasonAr: '',
  reasonHe: '',
  notify: true,
};

/**
 * The concrete dates a weekly practice actually falls on, from today out to
 * `months` ahead. A free date field let the admin pick a Thursday for a Sunday
 * practice, which silently produced a change that matched nothing.
 */
function upcomingDatesFor(dayOfWeek: number, months = 2): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);

  const end = new Date(cursor);
  end.setMonth(end.getMonth() + months);

  while (cursor <= end) {
    if (cursor.getDay() === dayOfWeek) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, '0');
      const d = String(cursor.getDate()).padStart(2, '0');
      out.push({ value: `${y}-${m}-${d}`, label: `${d}/${m}/${y}` });
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return out;
}

export function AdminChanges() {
  const { t } = useTranslation();
  const { pick, date, dayName } = useLocalized();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<ChangeForm>(EMPTY);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{ queued: number } | null>(null);

  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });

  const changes = useQuery({
    queryKey: ['admin-changes'],
    queryFn: () => api.get<ScheduleChange[]>('/admin/schedule-changes'),
  });

  const selectedGroup = groups.data?.find((g) => g.id === form.groupId);

  const create = useMutation({
    mutationFn: () =>
      api.post<{ change: ScheduleChange; delivery: { queued: number } }>('/admin/schedule-changes', {
        groupId: form.groupId,
        practiceSlotId: form.practiceSlotId || null,
        type: form.type,
        originalDate: form.originalDate,
        newDate: form.newDate || null,
        newStartTime: form.newStartTime || null,
        newEndTime: form.newEndTime || null,
        newLocationAr: form.newLocationHe || null,
        newLocationHe: form.newLocationHe || null,
        reasonAr: form.reasonHe || null,
        reasonHe: form.reasonHe || null,
        notify: form.notify,
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['admin-changes'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setResult(data.delivery);
      setOpen(false);
      setForm(EMPTY);
    },
    onError: (err) => setError(err),
  });

  const resend = useMutation({
    // Its own panel reports how many went out, which a generic toast would
    // only talk over.
    meta: { silent: true },
    mutationFn: (id: string) => api.post<{ queued: number }>(`/admin/schedule-changes/${id}/notify`, {}),
    onSuccess: (data) => setResult(data),
    onError: (err) => setError(err),
  });

  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`/admin/schedule-changes/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin-changes'] }),
    onError: (err) => setError(err),
  });

  const needsNewDate = form.type === 'MOVED' || form.type === 'EXTRA';
  const needsLocation = form.type === 'LOCATION';

  if (changes.isLoading) return <Loading />;

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}
      {result ? <Alert kind="success">{t('admin.changes.queued', { count: result.queued })}</Alert> : null}

      <div className="row-between">
        <div>
          <h2>{t('admin.changes.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.changes.subtitle')}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setForm({ ...EMPTY, groupId: groups.data?.[0]?.id ?? '' });
            setError(null);
            setResult(null);
            setOpen(true);
          }}
        >
          + {t('admin.changes.add')}
        </button>
      </div>

      {changes.data && changes.data.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('admin.changes.type')}</th>
                <th>{t('admin.changes.group')}</th>
                <th>{t('admin.changes.originalDate')}</th>
                <th>{t('admin.changes.newDate')}</th>
                <th>{t('schedule.reason')}</th>
                <th>{t('common.status')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {changes.data.map((change) => (
                <tr key={change.id}>
                  <td>
                    <Badge tone={change.type === 'CANCELLED' ? 'danger' : change.type === 'EXTRA' ? 'green' : 'orange'}>
                      {t(`admin.changes.types.${change.type}`)}
                    </Badge>
                  </td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="dot" style={{ background: change.group?.color ?? 'var(--brand)' }} />
                      {pick(change.group, 'name')}
                    </div>
                  </td>
                  <td className="num">{date(change.originalDate)}</td>
                  <td className="num">
                    {change.newDate ? date(change.newDate) : '—'}
                    {change.newStartTime ? ` ${change.newStartTime}` : ''}
                  </td>
                  <td className="muted small">{pick(change, 'reason') || '—'}</td>
                  <td>
                    {change.notifiedAt ? (
                      <Badge tone="green">{t('admin.messages.statuses.SENT')}</Badge>
                    ) : (
                      <Badge>{t('admin.messages.statuses.QUEUED')}</Badge>
                    )}
                  </td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={resend.isPending}
                        onClick={() => resend.mutate(change.id)}
                      >
                        {t('admin.changes.resend')}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => {
                          if (window.confirm(t('common.confirmDelete'))) remove.mutate(change.id);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card">
          <Empty icon="📢" title={t('common.noResults')} />
        </div>
      )}

      {open ? (
        <Modal
          title={t('admin.changes.add')}
          onClose={() => setOpen(false)}
          wide
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  create.isPending ||
                  !form.groupId ||
                  !form.originalDate ||
                  (form.type !== 'EXTRA' && !form.practiceSlotId)
                }
                onClick={() => create.mutate()}
              >
                {create.isPending ? t('common.saving') : form.notify ? t('admin.changes.notify') : t('common.save')}
              </button>
            </>
          }
        >
          {error ? <ErrorNote error={error} /> : null}

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.changes.group')}>
              <select
                className="select"
                value={form.groupId}
                onChange={(e) => setForm({ ...form, groupId: e.target.value, practiceSlotId: '' })}
              >
                <option value="">—</option>
                {groups.data?.map((group) => (
                  <option key={group.id} value={group.id}>
                    {pick(group, 'name')}
                  </option>
                ))}
              </select>
            </Field>

            <Field label={t('admin.changes.type')}>
              <select
                className="select"
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as ScheduleChangeType })}
              >
                <option value="CANCELLED">{t('admin.changes.types.CANCELLED')}</option>
                <option value="MOVED">{t('admin.changes.types.MOVED')}</option>
                <option value="EXTRA">{t('admin.changes.types.EXTRA')}</option>
                <option value="LOCATION">{t('admin.changes.types.LOCATION')}</option>
              </select>
            </Field>
          </div>

          {form.type !== 'EXTRA' && selectedGroup?.practices?.length ? (
            <Field label={t('admin.changes.whichPractice')} hint={t('admin.changes.oneTimeHint')}>
              <select
                className="select"
                value={form.practiceSlotId}
                onChange={(e) => setForm({ ...form, practiceSlotId: e.target.value, originalDate: '' })}
              >
                <option value="">—</option>
                {selectedGroup.practices.map((slot) => (
                  <option key={slot.id} value={slot.id}>
                    {dayName(slot.dayOfWeek)} {slot.startTime}–{slot.endTime}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {(() => {
            const slot = selectedGroup?.practices?.find((p) => p.id === form.practiceSlotId);

            // EXTRA has no existing slot, so any date is legitimate there.
            if (form.type === 'EXTRA' || !slot) {
              return (
                <Field label={t('admin.changes.originalDate')}>
                  <input
                    className="input num"
                    type="date"
                    value={form.originalDate}
                    onChange={(e) => setForm({ ...form, originalDate: e.target.value })}
                  />
                </Field>
              );
            }

            return (
              <Field
                label={t('admin.changes.originalDate')}
                hint={t('admin.changes.onlyOnDay', { day: dayName(slot.dayOfWeek) })}
              >
                <select
                  className="select num"
                  value={form.originalDate}
                  onChange={(e) => setForm({ ...form, originalDate: e.target.value })}
                >
                  <option value="">—</option>
                  {upcomingDatesFor(slot.dayOfWeek).map((d) => (
                    <option key={d.value} value={d.value}>
                      {dayName(slot.dayOfWeek)} {d.label}
                    </option>
                  ))}
                </select>
              </Field>
            );
          })()}

          {needsNewDate ? (
            <div className="grid grid-3" style={{ gap: 0, columnGap: 14 }}>
              <Field label={t('admin.changes.newDate')}>
                <input
                  className="input num"
                  type="date"
                  value={form.newDate}
                  onChange={(e) => setForm({ ...form, newDate: e.target.value })}
                />
              </Field>
              <Field label={t('admin.groups.startTime')}>
                <input
                  className="input num"
                  type="time"
                  value={form.newStartTime}
                  onChange={(e) => setForm({ ...form, newStartTime: e.target.value })}
                />
              </Field>
              <Field label={t('admin.groups.endTime')}>
                <input
                  className="input num"
                  type="time"
                  value={form.newEndTime}
                  onChange={(e) => setForm({ ...form, newEndTime: e.target.value })}
                />
              </Field>
            </div>
          ) : null}

          {needsNewDate || needsLocation ? (
            <Field label={`${t('admin.groups.locationHe')}${needsLocation ? '' : ` (${t('common.optional')})`}`}>
              <HallSelect value={form.newLocationHe} onChange={(v) => setForm({ ...form, newLocationHe: v })} />
            </Field>
          ) : null}

          <Field label={t('admin.changes.reasonHe')}>
            <input
              className="input"
              value={form.reasonHe}
              onChange={(e) => setForm({ ...form, reasonHe: e.target.value })}
            />
          </Field>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.notify}
              onChange={(e) => setForm({ ...form, notify: e.target.checked })}
            />
            {t('admin.changes.notify')}
          </label>
        </Modal>
      ) : null}
    </div>
  );
}
