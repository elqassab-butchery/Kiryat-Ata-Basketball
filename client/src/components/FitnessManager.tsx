import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { FitnessEntry, FitnessMetric, FitnessTeam, FitnessTest, HomeworkTeam } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { FitnessProgress } from './FitnessProgress';
import { TeamFilter } from './TeamFilter';
import { Badge, ConfirmDialog, Empty, ErrorNote, Field, Loading, Modal, PencilIcon, Stat, TrashIcon } from './ui';
import { METRICS, ageOn, changeOf, daysSinceLast, formatDelta, formatMetric, todayIso } from '../lib/fitness';

type Draft = Record<FitnessMetric, string>;
const EMPTY_DRAFT: Draft = { heightCm: '', weightKg: '', bodyFatPct: '', broadJumpCm: '', verticalJumpCm: '', sprintSec: '' };

/// "12,5" and "12.5" are both a number; blank is "not measured".
function parseValue(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function draftToMetrics(draft: Draft): Record<FitnessMetric, number | null> {
  const out = {} as Record<FitnessMetric, number | null>;
  for (const m of METRICS) out[m.key] = parseValue(draft[m.key]);
  return out;
}

/**
 * Staff side of the physical measurements: a team's players with their latest
 * results and the change since last time, who is due for a test, a testing-day
 * sheet for the whole team, and each player's full history.
 *
 * Used by the admin panel (every team, apiBase "/admin") and the coach area
 * (their own teams, apiBase "/coach"). Pass `teamId` when the surrounding page
 * already has a team picker.
 */
export function FitnessManager({
  apiBase,
  teams,
  teamId: outerTeamId,
}: {
  apiBase: '/admin' | '/coach';
  teams: HomeworkTeam[];
  teamId?: string | null;
}) {
  const { t } = useTranslation();
  const { date } = useLocalized();
  const queryClient = useQueryClient();

  const [ownTeamId, setOwnTeamId] = useState<string | null>(null);
  const chosen = outerTeamId === undefined ? ownTeamId : outerTeamId;
  // A team is required here; with none picked, the first one.
  const teamId = chosen ?? teams[0]?.id ?? null;

  const [sheetOpen, setSheetOpen] = useState(false);
  const [openPlayer, setOpenPlayer] = useState<string | null>(null);
  const [editing, setEditing] = useState<FitnessTest | null>(null);
  const [removing, setRemoving] = useState<FitnessTest | null>(null);

  const key = ['staff-fitness', apiBase, teamId];
  const team = useQuery({
    queryKey: key,
    queryFn: () => api.get<FitnessTeam>(`${apiBase}/fitness/team/${teamId}`),
    enabled: Boolean(teamId),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['staff-fitness', apiBase] });

  const remove = useMutation({
    mutationFn: (test: FitnessTest) => api.delete(`${apiBase}/fitness/${test.id}`),
    meta: { successMessage: t('fitness.deleted') },
    onSuccess: () => {
      setRemoving(null);
      refresh();
    },
  });

  if (teams.length === 0) return <Empty icon="🏀" title={t('fitness.noTeams')} />;

  const players = team.data?.players ?? [];
  const retest = team.data?.retestDays ?? 90;
  const measured = players.filter((p) => {
    const since = daysSinceLast(p.tests);
    return since !== null && since < retest;
  }).length;
  const due = players.length - measured;
  const playerEntry = players.find((p) => p.child.id === openPlayer) ?? null;

  return (
    <div className="stack">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'flex-start' }}>
        <div>
          <h2 style={{ margin: 0 }}>📈 {t('fitness.staffTitle')}</h2>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {t('fitness.staffSubtitle', { days: retest })}
          </p>
        </div>
        <button type="button" className="btn btn-primary" disabled={!teamId || players.length === 0} onClick={() => setSheetOpen(true)}>
          📝 {t('fitness.newRound')}
        </button>
      </div>

      {outerTeamId === undefined ? (
        <TeamFilter teams={teams} selectedId={teamId} onSelect={(id) => setOwnTeamId(id)} allowAll={false} />
      ) : null}

      {team.isLoading ? (
        <Loading />
      ) : team.isError ? (
        <ErrorNote error={team.error} />
      ) : players.length === 0 ? (
        <div className="card">
          <Empty icon="👟" title={t('fitness.noPlayers')} />
        </div>
      ) : (
        <>
          <div className="grid grid-3">
            <Stat icon="👥" label={t('fitness.players')} value={players.length} />
            <Stat icon="✅" label={t('fitness.measuredRecently', { days: retest })} value={measured} tone="green" />
            <Stat icon="⏰" label={t('fitness.dueCount')} value={due} tone={due > 0 ? 'danger' : undefined} />
          </div>

          <div className="card" style={{ padding: 0 }}>
            <div className="table-wrap">
              <table className="table fitness-team-table">
                <thead>
                  <tr>
                    <th>{t('fitness.player')}</th>
                    <th>{t('fitness.age')}</th>
                    <th>{t('fitness.lastTest')}</th>
                    {METRICS.map((m) => (
                      <th key={m.key}>
                        <span aria-hidden>{m.icon}</span> {t(`fitness.metricsShort.${m.key}`)}
                        <div className="fitness-th-unit">{t(`fitness.units.${m.key}`)}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {players.map(({ child, tests }) => {
                    const since = daysSinceLast(tests);
                    const isDue = since === null || since >= retest;
                    const age = ageOn(child.birthDate, new Date());
                    return (
                      <tr key={child.id} className="is-clickable" onClick={() => setOpenPlayer(child.id)}>
                        <td>
                          <button type="button" className="link-btn strong" onClick={() => setOpenPlayer(child.id)}>
                            {child.firstName} {child.lastName}
                          </button>
                        </td>
                        <td className="num">{age !== null ? Math.floor(age) : '—'}</td>
                        <td>
                          {tests.length ? <span className="num">{date(tests.at(-1)!.measuredAt)}</span> : null}{' '}
                          {isDue ? <Badge tone="warning">{tests.length ? t('fitness.due') : t('fitness.never')}</Badge> : null}
                        </td>
                        {METRICS.map((m) => {
                          const c = changeOf(tests, m.key);
                          return (
                            <td key={m.key} className="num">
                              {formatMetric(m.key, c.latest)}
                              {c.delta !== null && c.trend !== 'same' ? (
                                <span className={`fitness-mini-delta is-${c.trend} ltr`}>{formatDelta(m.key, c.delta)}</span>
                              ) : null}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {sheetOpen && team.data ? (
        <RoundSheet apiBase={apiBase} team={team.data} onClose={() => setSheetOpen(false)} onSaved={refresh} />
      ) : null}

      {playerEntry ? (
        <Modal title={`${playerEntry.child.firstName} ${playerEntry.child.lastName}`} onClose={() => setOpenPlayer(null)} wide="xl">
          <FitnessProgress
            entry={playerEntry}
            actions={(test) => (
              <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                <button type="button" className="icon-btn" aria-label={t('common.edit')} onClick={() => setEditing(test)}>
                  <PencilIcon />
                </button>
                <button type="button" className="icon-btn" aria-label={t('common.delete')} onClick={() => setRemoving(test)}>
                  <TrashIcon />
                </button>
              </span>
            )}
          />
        </Modal>
      ) : null}

      {editing ? <EditTest apiBase={apiBase} test={editing} onClose={() => setEditing(null)} onSaved={refresh} /> : null}

      {removing ? (
        <ConfirmDialog
          title={t('fitness.deleteTitle')}
          message={t('fitness.deleteMessage', { date: date(removing.measuredAt) })}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(removing)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
      {remove.isError ? <ErrorNote error={remove.error} /> : null}
    </div>
  );
}

/**
 * The testing-day sheet: one row per player, one column per metric, one date
 * for all. Blank cells are "not measured"; a player with a blank row is
 * skipped. Saving the same day twice updates rather than duplicates.
 */
function RoundSheet({
  apiBase,
  team,
  onClose,
  onSaved,
}: {
  apiBase: string;
  team: FitnessTeam;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const [day, setDay] = useState(todayIso());
  const [rows, setRows] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(team.players.map((p) => [p.child.id, { ...EMPTY_DRAFT }]))
  );

  // Height rarely changes much in a few months: show last time's as a hint.
  const lastOf = useMemo(
    () => Object.fromEntries(team.players.map((p: FitnessEntry) => [p.child.id, p.tests.at(-1) ?? null])),
    [team.players]
  );

  const filled = Object.values(rows).filter((d) => Object.values(d).some((v) => v.trim())).length;

  const save = useMutation({
    mutationFn: () =>
      api.post(`${apiBase}/fitness/batch`, {
        groupId: team.group.id,
        measuredAt: day,
        rows: Object.entries(rows)
          .filter(([, d]) => Object.values(d).some((v) => v.trim()))
          .map(([childId, d]) => ({ childId, ...draftToMetrics(d) })),
      }),
    meta: { successMessage: t('fitness.roundSaved') },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const set = (childId: string, metric: FitnessMetric, value: string) =>
    setRows((current) => ({ ...current, [childId]: { ...current[childId], [metric]: value } }));

  return (
    <Modal
      title={`${t('fitness.newRound')} · ${pick(team.group, 'name')}`}
      onClose={onClose}
      wide="xl"
      footer={
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end', width: '100%' }}>
          <span className="small muted" style={{ marginInlineEnd: 'auto' }}>
            {t('fitness.filledRows', { count: filled, total: team.players.length })}
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={filled === 0 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? t('common.saving') : t('fitness.saveRound')}
          </button>
        </div>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label={t('fitness.date')}>
            <input className="input ltr" type="date" value={day} max={todayIso()} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <p className="small muted" style={{ margin: 0, flex: '1 1 260px' }}>
            {t('fitness.sheetHint')}
          </p>
        </div>
        {save.isError ? <ErrorNote error={save.error} /> : null}
        <div className="table-wrap">
          <table className="table fitness-sheet">
            <thead>
              <tr>
                <th>{t('fitness.player')}</th>
                {METRICS.map((m) => (
                  <th key={m.key}>
                    <span aria-hidden>{m.icon}</span> {t(`fitness.metricsShort.${m.key}`)}
                    <div className="fitness-th-unit">{t(`fitness.units.${m.key}`)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {team.players.map(({ child }) => (
                <tr key={child.id}>
                  <td className="strong" style={{ whiteSpace: 'nowrap' }}>
                    {child.firstName} {child.lastName}
                  </td>
                  {METRICS.map((m) => {
                    const previous = lastOf[child.id]?.[m.key];
                    return (
                      <td key={m.key}>
                        <input
                          className="input fitness-cell ltr"
                          inputMode="decimal"
                          value={rows[child.id][m.key]}
                          placeholder={previous !== null && previous !== undefined ? formatMetric(m.key, previous) : ''}
                          aria-label={`${child.firstName} — ${t(`fitness.metrics.${m.key}`)}`}
                          onChange={(e) => set(child.id, m.key, e.target.value)}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}

/// One test, corrected: its date, any metric, a note.
function EditTest({ apiBase, test, onClose, onSaved }: { apiBase: string; test: FitnessTest; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [day, setDay] = useState(test.measuredAt.slice(0, 10));
  const [notes, setNotes] = useState(test.notes ?? '');
  const [draft, setDraft] = useState<Draft>(() => {
    const out = { ...EMPTY_DRAFT };
    for (const m of METRICS) out[m.key] = test[m.key] === null ? '' : String(test[m.key]);
    return out;
  });
  useEffect(() => setDay(test.measuredAt.slice(0, 10)), [test]);

  const save = useMutation({
    mutationFn: () => api.patch(`${apiBase}/fitness/${test.id}`, { measuredAt: day, notes: notes.trim() || null, ...draftToMetrics(draft) }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <Modal
      title={t('fitness.editTest')}
      onClose={onClose}
      footer={
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end', width: '100%' }}>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? t('common.saving') : t('common.save')}
          </button>
        </div>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        {save.isError ? <ErrorNote error={save.error} /> : null}
        <Field label={t('fitness.date')}>
          <input className="input ltr" type="date" value={day} max={todayIso()} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <div className="grid grid-2">
          {METRICS.map((m) => (
            <Field key={m.key} label={`${m.icon} ${t(`fitness.metrics.${m.key}`)} (${t(`fitness.units.${m.key}`)})`}>
              <input
                className="input ltr"
                inputMode="decimal"
                value={draft[m.key]}
                onChange={(e) => setDraft((d) => ({ ...d, [m.key]: e.target.value }))}
              />
            </Field>
          ))}
        </div>
        <Field label={`${t('fitness.notes')} (${t('common.optional')})`}>
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
