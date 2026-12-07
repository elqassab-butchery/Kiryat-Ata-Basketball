import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { CoachTeamsResponse } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { Page } from '../../components/Layout';
import { PracticeList } from '../../components/PracticeList';
import { AttendancePanel } from '../../components/AttendancePanel';
import { ChildDetail } from '../../components/ChildDetail';
import { TeamFilter } from '../../components/TeamFilter';
import { BirthdayAlert } from '../../components/BirthdayAlert';
import { LeagueLink } from '../../components/LeagueLink';
import { HomeworkManager } from '../../components/HomeworkManager';
import { FitnessManager } from '../../components/FitnessManager';
import { Badge, Empty, ErrorNote, Loading, Modal, Stat, toLocalPhone } from '../../components/ui';
import { RideListModal } from '../../components/RideList';
import { GRADES, type GameEvent, type Gender, type Grade } from '../../api/types';
import { Field, PhoneInput, isValidLocalPhone } from '../../components/ui';
import { monthLabel } from '../admin/Payroll';

type Tab = 'attendance' | 'teams' | 'practices' | 'games' | 'homework' | 'fitness' | 'pay';

/**
 * A coach's own area: mark today's attendance, look back at past sessions,
 * see rosters, upcoming practices and upcoming games — including the full
 * ride list, since a coach needs the headcount to organise the trip (unlike
 * a parent, who only sees their own).
 *
 * An admin lands here as a co-coach of every team, so "my teams" is the whole
 * club and they can take or review attendance for any group.
 */
export function CoachPage() {
  const { t } = useTranslation();
  const { isAdmin } = useAuth();
  const { pick, date, grade } = useLocalized();

  const [tab, setTab] = useState<Tab>('attendance');
  const [teamId, setTeamId] = useState<string | null>(null);
  /// The roster row that was tapped — its full record opens over the page.
  const [openChild, setOpenChild] = useState<{ id: string; name: string } | null>(null);
  const [ridesFor, setRidesFor] = useState<GameEvent | null>(null);
  const [playerForm, setPlayerForm] = useState<PlayerFormState | null>(null);

  const data = useQuery({
    queryKey: ['coach-teams'],
    queryFn: () => api.get<CoachTeamsResponse>('/coach/teams'),
  });

  /*
   * A coach with one team has already chosen it.
   *
   * The team chips hide themselves when there is nothing to switch between,
   * which is right for a filter and was wrong here: the attendance tab uses
   * the same control as a required selector and only opens once a team is
   * picked. A coach with a single team was shown "choose a team" above no
   * teams to choose from, and could not take attendance at all.
   *
   * Before the early returns below, because hooks cannot run after them.
   */
  const loaded = data.data?.teams;
  useEffect(() => {
    if (loaded?.length === 1) setTeamId((current) => current ?? loaded[0].id);
  }, [loaded]);

  if (data.isLoading) return <Loading />;
  if (data.isError) {
    return (
      <Page title={t('coach.title')}>
        <ErrorNote error={data.error} />
      </Page>
    );
  }

  const { teams, practices, events } = data.data!;

  if (teams.length === 0) {
    return (
      <Page title={t('coach.title')} subtitle={t('coach.subtitle')}>
        <div className="card">
          {/* An admin coaches every team, so an empty list means the club has
              no groups yet — not that nobody assigned them one. */}
          <Empty icon="🏀" title={isAdmin ? t('coach.noGroups') : t('coach.noTeams')} />
        </div>
      </Page>
    );
  }

  const shownTeams = teamId ? teams.filter((tm) => tm.id === teamId) : teams;
  const shownPractices = teamId ? practices.filter((p) => p.groupId === teamId) : practices;
  const shownEvents = teamId ? events.filter((e) => e.groupId === teamId) : events;
  const selectedTeam = teams.find((tm) => tm.id === teamId) ?? null;

  const TABS: { key: Tab; label: string }[] = [
    { key: 'attendance', label: t('admin.attendance.title') },
    { key: 'teams', label: t('coach.myTeams') },
    { key: 'practices', label: t('coach.upcomingPractices') },
    { key: 'games', label: t('coach.upcomingGames') },
    { key: 'homework', label: t('homework.tab') },
    { key: 'fitness', label: `📈 ${t('fitness.tab')}` },
    // An admin coaching every team has no salary of their own here.
    ...(isAdmin ? [] : [{ key: 'pay' as Tab, label: `💼 ${t('coach.myPay')}` }]),
  ];

  return (
    <Page title={t('coach.title')} subtitle={t('coach.subtitle')}>
      <BirthdayAlert apiBase="/coach" />

      <div className="tabs">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`tab${tab === item.key ? ' active' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div style={{ margin: '14px 0' }}>
        <TeamFilter teams={teams} selectedId={teamId} onSelect={setTeamId} allowAll={tab !== 'attendance' && tab !== 'fitness'} />
      </div>

      {tab === 'attendance' ? (
        !selectedTeam ? (
          <div className="card">
            <Empty icon="🏀" title={t('coach.pickTeamForAttendance')} />
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="dot" style={{ background: selectedTeam.color }} />
              <h3 style={{ margin: 0 }}>{pick(selectedTeam, 'name')}</h3>
            </div>
            <AttendancePanel apiBase="/coach" groupId={selectedTeam.id} />
          </div>
        )
      ) : null}

      {tab === 'teams' ? (
        <div className="grid grid-2">
          {shownTeams.map((team) => (
            <article key={team.id} className="card">
              <div className="row" style={{ gap: 8 }}>
                <span className="dot" style={{ background: team.color }} />
                <h3>{pick(team, 'name')}</h3>
                <Badge>{team.roster.length}</Badge>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  style={{ marginInlineStart: 'auto' }}
                  onClick={() => setPlayerForm({ mode: 'add', groupId: team.id, teamName: pick(team, 'name') })}
                >
                  + {t('coach.addPlayer')}
                </button>
              </div>
              <LeagueLink url={team.leagueUrl} />

              <hr className="sep" />

              {team.roster.length === 0 ? (
                <span className="muted small">{t('coach.emptyRoster')}</span>
              ) : (
                <div className="stack" style={{ gap: 8 }}>
                  {team.roster.map((child) => (
                    /* The whole row opens the child, rather than a separate
                       affordance at the end of it: on a phone the row is what
                       the thumb lands on, and there is nothing else here to
                       tap it for. */
                    <div key={child.id} className="roster-line">
                    <button
                      type="button"
                      className="row-between roster-row"
                      onClick={() => setOpenChild({ id: child.id, name: `${child.firstName} ${child.lastName}` })}
                      aria-label={`${child.firstName} ${child.lastName} — ${t('coach.openChild')}`}
                    >
                      <span className="small">
                        {child.firstName} {child.lastName} · {grade(child.grade)}
                        {/* A medical note is the reason a coach opens a child in
                            a hurry, so the roster flags that there is one. */}
                        {child.medicalNotes ? <span title={t('children.medicalNotes')}> ⚕</span> : null}
                      </span>
                      <span className="small muted num">
                        {child.parent.fullName} · {toLocalPhone(child.parent.phone)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('coach.editPlayer')}
                      aria-label={`${t('coach.editPlayer')} — ${child.firstName} ${child.lastName}`}
                      onClick={() =>
                        setPlayerForm({
                          mode: 'edit',
                          childId: child.id,
                          teamName: pick(team, 'name'),
                          initial: { firstName: child.firstName, lastName: child.lastName, gender: child.gender, grade: child.grade, medicalNotes: child.medicalNotes ?? '' },
                        })
                      }
                    >
                      ✏️
                    </button>
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      ) : null}

      {tab === 'practices' ? (
        <div className="card">
          <PracticeList practices={shownPractices} />
        </div>
      ) : null}

      {tab === 'games' ? (
        shownEvents.length === 0 ? (
          <div className="card">
            <Empty icon="🏀" title={t('events.empty')} />
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            {shownEvents.map((event) => (
              <article key={event.id} className="card">
                <div className="row" style={{ gap: 8 }}>
                  <span className="dot" style={{ background: event.group?.color ?? 'var(--brand)' }} />
                  <Badge tone={event.type === 'HOME_GAME' ? 'green' : 'orange'}>{t(`events.types.${event.type}`)}</Badge>
                  <strong>{pick(event.group, 'name')}</strong>
                  <span className="small muted num">
                    {date(event.date)} · {event.time}
                  </span>
                </div>

                {pick(event, 'opponent') ? (
                  <div className="small" style={{ marginTop: 6 }}>
                    <span className="muted">{t('events.opponent')}: </span>
                    {pick(event, 'opponent')}
                  </div>
                ) : null}

                {event.locationHe ? <div className="small muted">📍 {event.locationHe}</div> : null}

                {event.type === 'AWAY_GAME' ? (
                  (() => {
                    const inRide = event.rides?.filter((r) => r.choice === 'RIDE').length ?? 0;
                    const self = event.rides?.filter((r) => r.choice === 'SELF').length ?? 0;
                    const teamSize = teams.find((tm) => tm.id === event.groupId)?.roster.length ?? 0;
                    const noAnswer = Math.max(0, teamSize - inRide - self);
                    return (
                      <div className="game-ride" style={{ marginTop: 10 }}>
                        <div className="small strong">
                          🚌 {event.rideTime ? t('admin.events.rideLeaves', { time: event.rideTime }) : t('admin.events.noRideTime')}
                          {event.rideLocationHe ? <span className="muted"> · {event.rideLocationHe}</span> : null}
                        </div>
                        <div className="ride-counts">
                          <span className="ride-count is-in">✅ {t('admin.events.inRideN', { count: inRide })}</span>
                          <span className="ride-count is-self">🚗 {t('admin.events.selfN', { count: self })}</span>
                          <span className={`ride-count is-none${noAnswer > 0 ? ' has' : ''}`}>⏳ {t('admin.events.noAnswerN', { count: noAnswer })}</span>
                        </div>
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => setRidesFor(event)}>
                          {t('admin.events.rideList')}
                        </button>
                      </div>
                    );
                  })()
                ) : null}
              </article>
            ))}
          </div>
        )
      ) : null}

      {tab === 'homework' ? <HomeworkManager apiBase="/coach" teams={teams} teamId={teamId} /> : null}
      {tab === 'fitness' ? <FitnessManager apiBase="/coach" teams={teams} teamId={teamId} /> : null}

      {tab === 'pay' ? <CoachPay /> : null}

      {playerForm ? <PlayerFormModal state={playerForm} onClose={() => setPlayerForm(null)} /> : null}

      {ridesFor ? <RideListModal apiBase="/coach" game={ridesFor} onClose={() => setRidesFor(null)} /> : null}

      {openChild ? (
        <Modal title={openChild.name} onClose={() => setOpenChild(null)} wide>
          <ChildDetail childId={openChild.id} />
        </Modal>
      ) : null}
    </Page>
  );
}

interface CoachPayResponse {
  month: string;
  row: {
    weeklyHours: number;
    monthHours: number;
    payType: 'MONTHLY' | 'HOURLY' | null;
    rate: number | null;
    amount: number;
    status: 'DUE' | 'PAID';
    paidAt: string | null;
  } | null;
  history: { month: string; amount: number | null; status: 'DUE' | 'PAID' | null; paidAt: string | null }[];
}

/// The coach's own pay: this month's hours and amount, and the last six months.
function CoachPay() {
  const { t } = useTranslation();
  const { money, date } = useLocalized();
  const pay = useQuery({ queryKey: ['coach-pay'], queryFn: () => api.get<CoachPayResponse>('/coach/pay') });

  if (pay.isLoading) return <Loading />;
  if (pay.isError) return <ErrorNote error={pay.error} />;
  const { month, row, history } = pay.data!;

  return (
    <div className="stack">
      <p className="small muted" style={{ margin: 0 }}>
        {t('coach.payHint')}
      </p>
      {!row || row.rate === null ? (
        <div className="card">
          <Empty icon="💼" title={t('coach.noRate')} />
        </div>
      ) : (
        <div className="grid grid-4">
          <Stat icon="💰" label={t('coach.payMonth', { month: monthLabel(month) })} value={money(row.amount)} tone={row.status === 'PAID' ? 'green' : undefined} hint={row.status === 'PAID' ? `✓ ${t('payroll.paidOn', { date: row.paidAt ? date(row.paidAt) : '' })}` : t('payroll.waiting')} />
          <Stat icon="⏱️" label={t('payroll.hours')} value={row.monthHours} hint={t('payroll.perWeek', { hours: row.weeklyHours })} />
          <Stat icon="🏷️" label={t('payroll.rate')} value={`${money(row.rate)} ${row.payType === 'HOURLY' ? t('payroll.perHour') : t('payroll.perMonth')}`} />
        </div>
      )}
      <div className="card">
        <div className="card-head">
          <span className="card-title">{t('coach.payHistory')}</span>
        </div>
        <div className="stack" style={{ gap: 6 }}>
          {history.map((h) => (
            <div key={h.month} className="row-between small">
              <span>{monthLabel(h.month)}</span>
              <span className="num">
                {h.amount === null ? '—' : money(h.amount)}{' '}
                {h.status === 'PAID' ? <Badge tone="green">✓ {t('payroll.paidShort')}</Badge> : h.status === 'DUE' ? <Badge tone="warning">{t('payroll.waiting')}</Badge> : null}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface PlayerDraft {
  firstName: string;
  lastName: string;
  gender: Gender;
  grade: Grade;
  medicalNotes: string;
}

type PlayerFormState =
  | { mode: 'add'; groupId: string; teamName: string }
  | { mode: 'edit'; childId: string; teamName: string; initial: PlayerDraft };

/// Adding a player to the coach's team (with their parent), or correcting a player's details.
function PlayerFormModal({ state, onClose }: { state: PlayerFormState; onClose: () => void }) {
  const { t } = useTranslation();
  const { grade } = useLocalized();
  const queryClient = useQueryClient();
  const [d, setD] = useState<PlayerDraft>(state.mode === 'edit' ? state.initial : { firstName: '', lastName: '', gender: 'MALE', grade: 'G1', medicalNotes: '' });
  const [birthDate, setBirthDate] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [parentEmail, setParentEmail] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const set = (patch: Partial<PlayerDraft>) => setD((prev) => ({ ...prev, ...patch }));

  const ready =
    d.firstName.trim() &&
    d.lastName.trim() &&
    (state.mode === 'edit' || (parentName.trim().length >= 2 && isValidLocalPhone(parentPhone)));

  const save = useMutation({
    mutationFn: () => {
      const details = {
        firstName: d.firstName.trim(),
        lastName: d.lastName.trim(),
        gender: d.gender,
        grade: d.grade,
        medicalNotes: d.medicalNotes.trim() || null,
        ...(birthDate ? { birthDate } : {}),
      };
      return state.mode === 'add'
        ? api.post<{ newFamily: boolean; billed: boolean }>(`/coach/teams/${state.groupId}/players`, {
            ...details,
            parentName: parentName.trim(),
            parentPhone,
            parentEmail: parentEmail.trim() || null,
          })
        : api.patch(`/coach/children/${state.childId}`, details);
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['coach-teams'] });
      if (state.mode === 'add') {
        const r = data as { newFamily: boolean };
        setDone(r.newFamily ? t('coach.playerAddedNewFamily') : t('coach.playerAddedExistingFamily'));
      } else onClose();
    },
  });

  return (
    <Modal
      wide
      title={state.mode === 'add' ? t('coach.addPlayerTo', { team: state.teamName }) : t('coach.editPlayerTitle', { name: `${state.initial.firstName} ${state.initial.lastName}` })}
      onClose={onClose}
      footer={
        done ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
              {state.mode === 'add' ? `+ ${t('coach.addPlayer')}` : t('common.save')}
            </button>
          </>
        )
      }
    >
      {save.isError ? <ErrorNote error={save.error} /> : null}
      {done ? (
        <div className="alert alert-success" role="status">
          <span>✅</span>
          <span>{done}</span>
        </div>
      ) : (
        <>
          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('coach.firstName')}>
              <input className="input" value={d.firstName} onChange={(e) => set({ firstName: e.target.value })} autoFocus />
            </Field>
            <Field label={t('coach.lastName')}>
              <input className="input" value={d.lastName} onChange={(e) => set({ lastName: e.target.value })} />
            </Field>
            <Field label={t('coach.gender')}>
              <select className="select" value={d.gender} onChange={(e) => set({ gender: e.target.value as Gender })}>
                <option value="MALE">{t('coach.boy')}</option>
                <option value="FEMALE">{t('coach.girl')}</option>
              </select>
            </Field>
            <Field label={t('coach.grade')}>
              <select className="select" value={d.grade} onChange={(e) => set({ grade: e.target.value as Grade })}>
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {grade(g)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={`${t('coach.birthDate')} (${t('common.optional')})`}>
              <input className="input" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
            </Field>
            <Field label={`${t('coach.medicalNotes')} (${t('common.optional')})`}>
              <input className="input" value={d.medicalNotes} onChange={(e) => set({ medicalNotes: e.target.value })} />
            </Field>
          </div>

          {state.mode === 'add' ? (
            <div className="ride-form" style={{ marginTop: 6 }}>
              <div className="strong small" style={{ marginBottom: 6 }}>
                👨‍👩‍👧 {t('coach.parentSection')}
              </div>
              <p className="small muted" style={{ margin: '0 0 8px' }}>
                {t('coach.parentHint')}
              </p>
              <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                <Field label={t('coach.parentName')}>
                  <input className="input" value={parentName} onChange={(e) => setParentName(e.target.value)} />
                </Field>
                <Field label={t('coach.parentPhone')}>
                  <PhoneInput value={parentPhone} onChange={setParentPhone} />
                </Field>
                <Field label={`${t('coach.parentEmail')} (${t('common.optional')})`}>
                  <input className="input" type="email" dir="ltr" value={parentEmail} onChange={(e) => setParentEmail(e.target.value)} />
                </Field>
              </div>
            </div>
          ) : null}
        </>
      )}
    </Modal>
  );
}
