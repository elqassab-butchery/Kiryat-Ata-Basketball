import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { EventType, GameEvent, Group } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { Alert, Badge, Empty, ErrorNote, Field, Loading, Modal } from '../../components/ui';
import { HallSelect } from './Halls';
import { RideListModal } from '../../components/RideList';
import { GameScore } from '../../components/GameScore';
import { useSport } from '../../hooks/useSport';

/**
 * Games (משחקים) — home and away, and for away games the ride (הסעה).
 *
 * The filter row comes first, because the first question is always "which
 * games": home or away, coming up or played, one team or all. Each game is a
 * card; an away game's card carries its ride — when and where the bus leaves,
 * and three counts: in the ride, coming on their own, not answered yet. The
 * ride list itself is one tap away, split the same three ways.
 */

interface Form {
  groupId: string;
  type: EventType;
  opponentHe: string;
  date: string;
  time: string;
  locationHe: string;
  notesHe: string;
  rideTime: string;
  rideLocationHe: string;
  notify: boolean;
}

const EMPTY: Form = {
  groupId: '',
  type: 'HOME_GAME',
  opponentHe: '',
  date: '',
  time: '17:00',
  locationHe: '',
  notesHe: '',
  rideTime: '',
  rideLocationHe: '',
  notify: false,
};

type AdminGame = GameEvent & { rideSummary?: { inRide: number; self: number; noAnswer: number; team: number } };
type TypeFilter = 'all' | 'HOME_GAME' | 'AWAY_GAME';
type WhenFilter = 'upcoming' | 'past' | 'all';

function startOfToday(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function AdminEvents() {
  const { t } = useTranslation();
  const { pick, date, dayName } = useLocalized();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ridesFor, setRidesFor] = useState<AdminGame | null>(null);
  const [type, setType] = useState<TypeFilter>('all');
  const [when, setWhen] = useState<WhenFilter>('upcoming');
  const [team, setTeam] = useState('');

  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });
  const events = useQuery({ queryKey: ['admin-events'], queryFn: () => api.get<AdminGame[]>('/admin/events') });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-events'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const save = useMutation({
    mutationFn: () =>
      api.post<{ event: GameEvent; delivery: { queued: number } }>('/admin/events', {
        groupId: form.groupId,
        type: form.type,
        opponentAr: form.opponentHe || null,
        opponentHe: form.opponentHe || null,
        date: form.date,
        time: form.time,
        locationAr: form.locationHe || null,
        locationHe: form.locationHe || null,
        notesAr: form.notesHe || null,
        notesHe: form.notesHe || null,
        rideTime: form.type === 'AWAY_GAME' ? form.rideTime || null : null,
        rideLocationAr: form.type === 'AWAY_GAME' ? form.rideLocationHe || null : null,
        rideLocationHe: form.type === 'AWAY_GAME' ? form.rideLocationHe || null : null,
        notify: form.notify,
      }),
    onSuccess: (data) => {
      invalidate();
      setOpen(false);
      setForm(EMPTY);
      if (data.delivery.queued > 0) setNotice(t('admin.changes.queued', { count: data.delivery.queued }));
    },
    onError: (err) => setError(err),
  });

  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`/admin/events/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(err),
  });

  /// The played game whose result is being entered, and the two boxes.
  const [resultFor, setResultFor] = useState<AdminGame | null>(null);
  const [scores, setScores] = useState({ ours: '', theirs: '' });
  const { sportId } = useSport();
  const saveResult = useMutation({
    meta: { successMessage: t('admin.events.resultSaved') },
    mutationFn: (body: { ourScore: number | null; theirScore: number | null }) => api.put(`/admin/events/${resultFor!.id}/result`, body),
    onSuccess: () => {
      setResultFor(null);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['events'] });
      void queryClient.invalidateQueries({ queryKey: ['player-me'] });
    },
  });
  const oursN = scores.ours === '' ? null : Number(scores.ours);
  const theirsN = scores.theirs === '' ? null : Number(scores.theirs);
  const scoresValid = oursN !== null && theirsN !== null && Number.isInteger(oursN) && Number.isInteger(theirsN) && oursN >= 0 && theirsN >= 0;
  // No draws in basketball — overtime decides it. The server refuses one too.
  const drawNotAllowed = scoresValid && oursN === theirsN && sportId === 'basketball';

  const today = startOfToday();
  const inWindow = useMemo(
    () =>
      (events.data ?? [])
        .filter((e) => (when === 'upcoming' ? new Date(e.date).getTime() >= today : when === 'past' ? new Date(e.date).getTime() < today : true))
        .filter((e) => !team || e.groupId === team)
        // Upcoming soonest first; played most recent first.
        .sort((a, b) => (when === 'upcoming' ? 1 : -1) * (new Date(a.date).getTime() - new Date(b.date).getTime() || a.time.localeCompare(b.time))),
    [events.data, when, team, today]
  );
  const counts = {
    all: inWindow.length,
    HOME_GAME: inWindow.filter((e) => e.type === 'HOME_GAME').length,
    AWAY_GAME: inWindow.filter((e) => e.type === 'AWAY_GAME').length,
  };
  const shown = inWindow.filter((e) => type === 'all' || e.type === type);

  if (events.isLoading) return <Loading />;

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}
      {notice ? <Alert kind="success">{notice}</Alert> : null}

      <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>{t('admin.events.title')}</h2>
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            {t('admin.events.subtitleNew')}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setForm({ ...EMPTY, groupId: groups.data?.[0]?.id ?? '' });
            setError(null);
            setOpen(true);
          }}
        >
          + {t('admin.events.add')}
        </button>
      </div>

      {/* The filters — home or away first, then when, then which team. */}
      <div className="card card-tight filter-bar">
        <div className="segmented" role="radiogroup" aria-label={t('admin.events.filterType')}>
          {(['all', 'HOME_GAME', 'AWAY_GAME'] as TypeFilter[]).map((key) => (
            <button key={key} type="button" role="radio" aria-checked={type === key} className={`segment${type === key ? ' active' : ''}`} onClick={() => setType(key)}>
              {t(`admin.events.filter.${key}`)} <span className="chip-count">{counts[key]}</span>
            </button>
          ))}
        </div>
        <div className="segmented" role="radiogroup" aria-label={t('admin.events.filterWhen')}>
          {(['upcoming', 'past', 'all'] as WhenFilter[]).map((key) => (
            <button key={key} type="button" role="radio" aria-checked={when === key} className={`segment${when === key ? ' active' : ''}`} onClick={() => setWhen(key)}>
              {t(`admin.events.when.${key}`)}
            </button>
          ))}
        </div>
        <select className="select" value={team} onChange={(e) => setTeam(e.target.value)} aria-label={t('admin.changes.group')} style={{ width: 'auto', minWidth: 160 }}>
          <option value="">{t('admin.events.allTeams')}</option>
          {groups.data?.map((group) => (
            <option key={group.id} value={group.id}>
              {pick(group, 'name')}
            </option>
          ))}
        </select>
      </div>

      {shown.length === 0 ? (
        <div className="card">
          <Empty icon="🏟️" title={t('admin.events.noneForFilter')} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {shown.map((game) => {
            const away = game.type === 'AWAY_GAME';
            const d = new Date(game.date);
            const ride = game.rideSummary;
            return (
              <div key={game.id} className={`card game-card${away ? ' is-away' : ' is-home'}`}>
                <div className="game-date">
                  <span className="small">{dayName(d.getDay())}</span>
                  <span className="strong num">{date(game.date).slice(0, 5)}</span>
                  <span className="num small" dir="ltr">
                    {game.time}
                  </span>
                </div>

                <div className="game-main">
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <Badge tone={away ? 'orange' : 'green'}>{away ? `🚌 ${t('admin.events.types.AWAY_GAME')}` : `🏠 ${t('admin.events.types.HOME_GAME')}`}</Badge>
                    <span className="row strong" style={{ gap: 6 }}>
                      <span className="dot" style={{ background: game.group?.color ?? 'var(--brand)' }} aria-hidden />
                      {pick(game.group, 'name')}
                    </span>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    {t('admin.events.vs')} <span className="strong">{pick(game, 'opponent') || '—'}</span>
                  </div>
                  {game.locationHe ? <div className="small muted">📍 {game.locationHe}</div> : null}

                  {/* A played game: its result, entered here. */}
                  {d.getTime() < today + 24 * 60 * 60 * 1000 ? (
                    <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                      {game.ourScore != null ? (
                        <GameScore ours={game.ourScore} theirs={game.theirScore} />
                      ) : d.getTime() < today ? (
                        <Badge tone="warning">⏳ {t('admin.events.noResult')}</Badge>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setResultFor(game);
                          setScores({ ours: game.ourScore != null ? String(game.ourScore) : '', theirs: game.theirScore != null ? String(game.theirScore) : '' });
                          saveResult.reset();
                        }}
                      >
                        {game.ourScore != null ? `✏️ ${t('admin.events.editResult')}` : `🏁 ${t('admin.events.enterResult')}`}
                      </button>
                    </div>
                  ) : null}
                </div>

                {away ? (
                  <div className="game-ride">
                    <div className="small strong">
                      🚌 {game.rideTime ? t('admin.events.rideLeaves', { time: game.rideTime }) : t('admin.events.noRideTime')}
                    </div>
                    {game.rideLocationHe ? <div className="small muted">{game.rideLocationHe}</div> : null}
                    {ride ? (
                      <div className="ride-counts">
                        <span className="ride-count is-in">✅ {t('admin.events.inRideN', { count: ride.inRide })}</span>
                        <span className="ride-count is-self">🚗 {t('admin.events.selfN', { count: ride.self })}</span>
                        <span className={`ride-count is-none${ride.noAnswer > 0 ? ' has' : ''}`}>⏳ {t('admin.events.noAnswerN', { count: ride.noAnswer })}</span>
                      </div>
                    ) : null}
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setRidesFor(game)}>
                      {t('admin.events.rideList')}
                    </button>
                  </div>
                ) : (
                  <div className="game-ride is-home small muted">{t('admin.events.homeNoRide')}</div>
                )}

                <button
                  type="button"
                  className="icon-btn game-delete"
                  aria-label={t('common.delete')}
                  title={t('common.delete')}
                  onClick={() => {
                    if (window.confirm(t('common.confirmDelete'))) remove.mutate(game.id);
                  }}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}

      {resultFor ? (
        <Modal
          title={`🏁 ${t('admin.events.resultTitle')}`}
          onClose={() => setResultFor(null)}
          footer={
            <>
              {resultFor.ourScore != null ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ color: 'var(--danger)', marginInlineEnd: 'auto' }}
                  disabled={saveResult.isPending}
                  onClick={() => {
                    if (window.confirm(t('admin.events.clearResultConfirm'))) saveResult.mutate({ ourScore: null, theirScore: null });
                  }}
                >
                  {t('admin.events.clearResult')}
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost" onClick={() => setResultFor(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!scoresValid || drawNotAllowed || saveResult.isPending}
                onClick={() => saveResult.mutate({ ourScore: oursN, theirScore: theirsN })}
              >
                {saveResult.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {saveResult.error ? <ErrorNote error={saveResult.error} /> : null}
          <p className="muted small" style={{ marginTop: 0 }}>
            {date(resultFor.date)} · {resultFor.time} ·{' '}
            {resultFor.type === 'AWAY_GAME' ? t('admin.events.types.AWAY_GAME') : t('admin.events.types.HOME_GAME')}
          </p>
          {/* Scoreboard: our team, then the opponent. */}
          <div className="row" style={{ gap: 12, alignItems: 'flex-end', justifyContent: 'center', flexWrap: 'wrap' }}>
            <Field label={pick(resultFor.group, 'name') || t('admin.events.us')}>
              <input
                className="input num"
                type="number"
                inputMode="numeric"
                min={0}
                max={999}
                autoFocus
                value={scores.ours}
                onChange={(e) => setScores({ ...scores, ours: e.target.value })}
                style={{ width: 110, fontSize: '1.6rem', textAlign: 'center' }}
              />
            </Field>
            <span className="strong" style={{ fontSize: '1.6rem', paddingBottom: 18 }}>
              :
            </span>
            <Field label={pick(resultFor, 'opponent') || t('admin.events.them')}>
              <input
                className="input num"
                type="number"
                inputMode="numeric"
                min={0}
                max={999}
                value={scores.theirs}
                onChange={(e) => setScores({ ...scores, theirs: e.target.value })}
                style={{ width: 110, fontSize: '1.6rem', textAlign: 'center' }}
              />
            </Field>
          </div>
          {scoresValid ? (
            <div className="center" style={{ marginTop: 4 }}>
              {drawNotAllowed ? (
                <Alert kind="warning">{t('errors.no_draws_in_sport')}</Alert>
              ) : (
                <GameScore ours={oursN} theirs={theirsN} />
              )}
            </div>
          ) : null}
          <p className="small muted" style={{ marginBottom: 0 }}>
            {t('admin.events.resultHint')}
          </p>
        </Modal>
      ) : null}

      {open ? (
        <Modal
          title={t('admin.events.add')}
          onClose={() => setOpen(false)}
          wide
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </button>
              <button type="button" className="btn btn-primary" disabled={save.isPending || !form.groupId || !form.date || !form.time} onClick={() => save.mutate()}>
                {save.isPending ? t('common.saving') : form.notify ? t('admin.changes.notify') : t('common.save')}
              </button>
            </>
          }
        >
          {error ? <ErrorNote error={error} /> : null}

          <div className="choice-row">
            {(['HOME_GAME', 'AWAY_GAME'] as EventType[]).map((kind) => (
              <button key={kind} type="button" className={`choice${form.type === kind ? ' active' : ''}`} onClick={() => setForm({ ...form, type: kind })}>
                <span style={{ fontSize: '1.5rem' }}>{kind === 'HOME_GAME' ? '🏠' : '🚌'}</span>
                <span className="strong">{t(`admin.events.types.${kind}`)}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.changes.group')}>
              <select className="select" value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
                <option value="">—</option>
                {groups.data?.map((group) => (
                  <option key={group.id} value={group.id}>
                    {pick(group, 'name')}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('admin.events.opponentHe')}>
              <input className="input" value={form.opponentHe} onChange={(e) => setForm({ ...form, opponentHe: e.target.value })} />
            </Field>
            <Field label={t('admin.events.gameDate')}>
              <input className="input num" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </Field>
            <Field label={t('admin.events.gameTime')}>
              <input className="input num" type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </Field>
          </div>

          <Field label={`${t('admin.groups.locationHe')} (${t('common.optional')})`}>
            {form.type === 'HOME_GAME' ? (
              <HallSelect value={form.locationHe} onChange={(v) => setForm({ ...form, locationHe: v })} />
            ) : (
              <input className="input" value={form.locationHe} onChange={(e) => setForm({ ...form, locationHe: e.target.value })} />
            )}
          </Field>

          {form.type === 'AWAY_GAME' ? (
            <div className="ride-form">
              <div className="strong small">🚌 {t('admin.events.rideSection')}</div>
              <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                <Field label={t('admin.events.rideTime')}>
                  <input className="input num" type="time" value={form.rideTime} onChange={(e) => setForm({ ...form, rideTime: e.target.value })} />
                </Field>
                <Field label={t('admin.events.rideLocationHe')}>
                  <input className="input" value={form.rideLocationHe} onChange={(e) => setForm({ ...form, rideLocationHe: e.target.value })} placeholder={t('admin.events.ridePlaceholder')} />
                </Field>
              </div>
            </div>
          ) : null}

          <label className="checkbox-row">
            <input type="checkbox" checked={form.notify} onChange={(e) => setForm({ ...form, notify: e.target.checked })} />
            {t('admin.changes.notify')}
          </label>
        </Modal>
      ) : null}

      {ridesFor ? <RideListModal apiBase="/admin" game={ridesFor} onClose={() => setRidesFor(null)} /> : null}
    </div>
  );
}
