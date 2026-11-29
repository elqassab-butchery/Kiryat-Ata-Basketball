import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { HomeworkCompletions, HomeworkTeam, StaffHomework } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { DueBadge, HomeworkBody } from './HomeworkList';
import { TeamFilter } from './TeamFilter';
import { Badge, Empty, ErrorNote, Field, Loading, Modal, ProgressBar } from './ui';

interface Form {
  groupId: string;
  title: string;
  description: string;
  dueDate: string;
  linkUrl: string;
}

const EMPTY: Form = { groupId: '', title: '', description: '', dueDate: '', linkUrl: '' };

/// "youtube.com/…" typed without a scheme is still meant as a web link.
function normaliseLink(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * Staff side of homework: list, add/edit/delete, and who on the team has done
 * each one. Used by the admin panel (every team, apiBase "/admin") and by the
 * coach area (their own teams, apiBase "/coach").
 *
 * Pass `teamId` when the surrounding page already has a team picker; leave it
 * undefined and this renders its own.
 */
export function HomeworkManager({
  apiBase,
  teams,
  teamId: outerTeamId,
}: {
  apiBase: '/admin' | '/coach';
  teams: HomeworkTeam[];
  teamId?: string | null;
}) {
  const { t } = useTranslation();
  const { pick, dateTime } = useLocalized();
  const queryClient = useQueryClient();

  const [ownTeamId, setOwnTeamId] = useState<string | null>(null);
  const teamId = outerTeamId === undefined ? ownTeamId : outerTeamId;

  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<unknown>(null);
  const [whoFor, setWhoFor] = useState<StaffHomework | null>(null);

  const listKey = ['staff-homework', apiBase];
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => api.get<StaffHomework[]>(`${apiBase}/homework`),
  });

  const completions = useQuery({
    queryKey: ['staff-homework-completions', apiBase, whoFor?.id],
    queryFn: () => api.get<HomeworkCompletions>(`${apiBase}/homework/${whoFor!.id}/completions`),
    enabled: Boolean(whoFor),
  });

  const invalidate = () => void queryClient.invalidateQueries({ queryKey: listKey });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        groupId: form.groupId,
        title: form.title.trim(),
        description: form.description.trim() || null,
        dueDate: form.dueDate || null,
        linkUrl: normaliseLink(form.linkUrl),
      };
      return editingId
        ? api.patch(`${apiBase}/homework/${editingId}`, payload)
        : api.post(`${apiBase}/homework`, payload);
    },
    onSuccess: () => {
      invalidate();
      setOpen(false);
      setEditingId(null);
      setForm(EMPTY);
    },
    onError: (err) => setError(err),
  });

  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`${apiBase}/homework/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(err),
  });

  const openNew = () => {
    setForm({ ...EMPTY, groupId: teamId ?? teams[0]?.id ?? '' });
    setEditingId(null);
    setError(null);
    setOpen(true);
  };

  const openEdit = (item: StaffHomework) => {
    setForm({
      groupId: item.groupId,
      title: item.title,
      description: item.description ?? '',
      dueDate: item.dueDate ? item.dueDate.slice(0, 10) : '',
      linkUrl: item.linkUrl ?? '',
    });
    setEditingId(item.id);
    setError(null);
    setOpen(true);
  };

  if (list.isLoading) return <Loading />;

  const items = (list.data ?? []).filter((item) => !teamId || item.groupId === teamId);

  return (
    <div className="stack">
      {error && !open ? <ErrorNote error={error} /> : null}
      {list.isError ? <ErrorNote error={list.error} /> : null}

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h2 style={{ margin: 0 }}>{t('homework.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('homework.staffSubtitle')}
          </p>
        </div>
        <button type="button" className="btn btn-primary" disabled={teams.length === 0} onClick={openNew}>
          + {t('homework.add')}
        </button>
      </div>

      {outerTeamId === undefined ? (
        <TeamFilter teams={teams} selectedId={ownTeamId} onSelect={setOwnTeamId} />
      ) : null}

      {teams.length === 0 ? (
        <div className="card">
          <Empty icon="🏀" title={t('homework.noTeams')} />
        </div>
      ) : items.length === 0 ? (
        <div className="card">
          <Empty icon="📝" title={t('homework.emptyStaff')} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {items.map((item) => (
            <article key={item.id} className="card hw-card">
              <div className="hw-head">
                <span className="dot" style={{ background: item.group.color }} />
                <span className="small muted">{pick(item.group, 'name')}</span>
                <DueBadge homework={item} />
              </div>
              <h4 className="hw-title">{item.title}</h4>
              <HomeworkBody homework={item} />

              <div className="hw-progress">
                <ProgressBar value={item.doneCount} max={item.teamSize} />
                <span className="small muted num">
                  {t('homework.doneCount', { done: item.doneCount, total: item.teamSize })}
                </span>
              </div>

              <div className="row-between" style={{ flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                <span className="small muted">
                  {item.createdBy ? t('homework.assignedBy', { name: item.createdBy.fullName }) : null}
                </span>
                <div className="row" style={{ gap: 4 }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWhoFor(item)}>
                    {t('homework.whoDid')}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(item)}>
                    {t('common.edit')}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t('common.delete')}
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(t('common.confirmDelete'))) remove.mutate(item.id);
                    }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {open ? (
        <Modal
          title={editingId ? t('homework.edit') : t('homework.add')}
          onClose={() => setOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={save.isPending || !form.groupId || !form.title.trim()}
                onClick={() => save.mutate()}
              >
                {save.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {error ? <ErrorNote error={error} /> : null}

          <Field label={t('homework.team')}>
            <select className="select" value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
              <option value="">—</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {pick(team, 'name')}
                </option>
              ))}
            </select>
          </Field>

          <Field label={t('homework.titleLabel')}>
            <input
              className="input"
              maxLength={160}
              placeholder={t('homework.titlePlaceholder')}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </Field>

          <Field label={`${t('homework.description')} (${t('common.optional')})`}>
            <textarea
              className="textarea"
              rows={4}
              maxLength={4000}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </Field>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={`${t('homework.dueDate')} (${t('common.optional')})`}>
              <input
                className="input num"
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
              />
            </Field>
            <Field label={`${t('homework.link')} (${t('common.optional')})`}>
              <input
                className="input"
                type="url"
                dir="ltr"
                inputMode="url"
                placeholder="https://youtube.com/…"
                value={form.linkUrl}
                onChange={(e) => setForm({ ...form, linkUrl: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      ) : null}

      {whoFor ? (
        <Modal title={`${t('homework.whoDid')} — ${whoFor.title}`} onClose={() => setWhoFor(null)}>
          {completions.isLoading ? (
            <Loading />
          ) : completions.isError ? (
            <ErrorNote error={completions.error} />
          ) : completions.data && completions.data.roster.length > 0 ? (
            <div className="stack" style={{ gap: 6 }}>
              {completions.data.roster.map((child) => (
                <div key={child.id} className="row-between small">
                  <span>
                    {child.firstName} {child.lastName}
                  </span>
                  {child.done ? (
                    <Badge tone="green">
                      ✓ {t('homework.done')} · <span className="num">{dateTime(child.doneAt)}</span>
                    </Badge>
                  ) : (
                    <Badge>{t('homework.notDone')}</Badge>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Empty icon="👥" title={t('coach.emptyRoster')} />
          )}
        </Modal>
      ) : null}
    </div>
  );
}
