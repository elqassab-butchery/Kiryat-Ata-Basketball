import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { EnrollmentStatus, FamilyHomework, Grade, PracticeOccurrence } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { PracticeList } from '../components/PracticeList';
import { PlayerIdCard } from '../components/PlayerIdCard';
import { Alert, ConfirmDialog, Empty, ErrorNote, Loading, Stat } from '../components/ui';
import { toast } from '../context/ToastContext';
import { LeagueLink } from '../components/LeagueLink';
import { HomeworkList } from '../components/HomeworkList';
import { GameScore } from '../components/GameScore';
import { PlayerFitness } from './Fitness';

/**
 * A player's own area.
 *
 * Written for a child looking at a phone, so it answers "when do I train" at
 * the top and leaves everything else below. There is deliberately no money
 * on this screen and no way to reach any: a player's account cannot see the
 * family's payments, and the server would refuse if it asked.
 */

interface Team {
  id: string;
  nameAr: string;
  nameHe: string;
  color: string;
  coachName: string | null;
  status: EnrollmentStatus;
}

interface PlayerEvent {
  id: string;
  type: string;
  date: string;
  time: string;
  opponentAr: string | null;
  opponentHe: string | null;
  locationAr: string | null;
  locationHe: string | null;
  rideTime?: string | null;
  rideLocationHe?: string | null;
  ourScore?: number | null;
  theirScore?: number | null;
  rides?: { choice: 'RIDE' | 'SELF' }[];
  group: { id: string; nameAr: string; nameHe: string; color: string };
}

interface PlayerMe {
  child: {
    id: string;
    firstName: string;
    lastName: string;
    grade: Grade;
    birthDate: string | null;
    age: number | null;
    photoUrl: string | null;
  };
  teams: Team[];
  practices: PracticeOccurrence[];
  events: PlayerEvent[];
  attendance: {
    present: number;
    absent: number;
    total: number;
    rate: number | null;
    recent: { id: string; date: string; present: boolean }[];
  };
}

interface TeamRoster {
  id: string;
  nameAr: string;
  nameHe: string;
  color: string;
  coachName: string | null;
  leagueUrl: string | null;
  roster: { id: string; firstName: string; lastName: string; photoUrl: string | null }[];
}

export function PlayerPage() {
  const { t } = useTranslation();
  const { pick, date } = useLocalized();
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const [tab, setTab] = useState<'home' | 'games' | 'homework' | 'fitness' | 'schedule'>('home');
  const [gamesView, setGamesView] = useState<'upcoming' | 'past'>('upcoming');
  /// The tick waiting for "are you sure", and the cheer after it.
  const [confirm, setConfirm] = useState<{ homework: FamilyHomework; childId: string; done: boolean } | null>(null);
  const [cheer, setCheer] = useState<string | null>(null);

  const me = useQuery({ queryKey: ['player-me'], queryFn: () => api.get<PlayerMe>('/player/me') });

  const roster = useQuery({
    queryKey: ['player-team', openTeam],
    queryFn: () => api.get<TeamRoster>(`/player/team/${openTeam}`),
    enabled: Boolean(openTeam),
  });

  const queryClient = useQueryClient();
  const homework = useQuery({
    queryKey: ['player-homework'],
    queryFn: () => api.get<FamilyHomework[]>('/player/homework'),
  });
  const [homeworkBusy, setHomeworkBusy] = useState<string | null>(null);
  const toggleHomework = useMutation({
    // The dialog asked first; the cheer below says it worked.
    meta: { silent: true },
    mutationFn: (vars: { homeworkId: string; childId: string; done: boolean; title: string }) =>
      api.put(`/player/homework/${vars.homeworkId}/done`, { done: vars.done }),
    onMutate: (vars) => setHomeworkBusy(`${vars.homeworkId}:${vars.childId}`),
    onSuccess: (_data, vars) => {
      setConfirm(null);
      const message = vars.done ? t('player.homeworkCheer', { title: vars.title }) : t('player.homeworkUndone', { title: vars.title });
      setCheer(message);
      toast().success(message);
    },
    onError: () => setConfirm(null),
    onSettled: () => {
      setHomeworkBusy(null);
      void queryClient.invalidateQueries({ queryKey: ['player-homework'] });
    },
  });

  if (me.isLoading) return <Loading />;
  if (me.isError) {
    return (
      <Page title={t('player.title')}>
        <ErrorNote error={me.error} />
      </Page>
    );
  }

  const data = me.data!;
  const openHomework = (homework.data ?? []).filter((h) => !h.children.every((c) => c.done)).length;
  const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
  const upcomingGames = data.events.filter((e) => new Date(e.date) >= todayStart);
  // Played games newest first.
  const pastGames = data.events.filter((e) => new Date(e.date) < todayStart).reverse();
  const shownGames = gamesView === 'upcoming' ? upcomingGames : pastGames;

  return (
    <Page title={t('player.title')} subtitle={t('player.subtitle', { name: data.child.firstName })}>
      <div className="tabs" style={{ marginBottom: 16 }}>
        {(
          [
            ['home', `🏅 ${t('player.tabs.home')}`],
            ['games', `🏆 ${t('player.tabs.games')}`],
            ['homework', `📝 ${t('player.tabs.homework')}`],
            ['fitness', `📈 ${t('fitness.myTab')}`],
            ['schedule', `🗓️ ${t('player.tabs.schedule')}`],
          ] as const
        ).map(([key, label]) => (
          <button key={key} type="button" className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key)}>
            {label}
            {key === 'homework' && openHomework > 0 ? <span className="tab-count">{openHomework}</span> : null}
            {key === 'games' && upcomingGames.length > 0 ? <span className="tab-count">{upcomingGames.length}</span> : null}
          </button>
        ))}
      </div>
      {/* Their card, the same one the club prints — a child asking to see
          their card means this, not a summary of it. */}
      {tab === 'fitness' ? <PlayerFitness /> : null}
      {tab === 'home' ? <PlayerIdCard player={{ ...data.child, teams: data.teams }} /> : null}

      {data.teams.length === 0 ? (
        <div className="card" style={{ marginTop: 16 }}>
          <Empty icon="🏀" title={t('player.noTeam')} />
        </div>
      ) : null}

      {tab === 'schedule' ? (
      <section style={{ marginTop: 20 }}>
        <h3>{t('player.nextPractices')}</h3>
        {data.practices.length > 0 ? (
          <PracticeList practices={data.practices} />
        ) : (
          <div className="card">
            <Empty icon="🗓️" title={t('player.noPractices')} />
          </div>
        )}
      </section>
      ) : null}

      {/* All of the player's games: what is coming, and what was played. */}
      {tab === 'games' ? (
      <section style={{ marginTop: 20 }}>
        <div className="tabs" style={{ marginBottom: 12 }}>
          <button type="button" className={`tab${gamesView === 'upcoming' ? ' active' : ''}`} onClick={() => setGamesView('upcoming')}>
            {t('player.nextGames')}
            {upcomingGames.length > 0 ? <span className="tab-count">{upcomingGames.length}</span> : null}
          </button>
          <button type="button" className={`tab${gamesView === 'past' ? ' active' : ''}`} onClick={() => setGamesView('past')}>
            {t('player.pastGames')}
            {pastGames.length > 0 ? <span className="tab-count">{pastGames.length}</span> : null}
          </button>
        </div>
        {shownGames.length > 0 ? (
          <div className="stack" style={{ gap: 8 }}>
            {shownGames.map((event) => (
              <article className="card row-between" key={event.id} style={gamesView === 'past' ? { opacity: 0.85 } : undefined}>
                <div style={{ minWidth: 0 }}>
                  <strong>{pick(event, 'opponent') || t('player.game')}</strong>
                  <p className="muted small" style={{ margin: 0 }}>
                    {pick(event, 'location') || pick(event.group, 'name')}
                  </p>
                  <p className="small" style={{ margin: '4px 0 0' }}>
                    {event.type === 'HOME_GAME' ? `🏠 ${t('events.types.HOME_GAME')}` : `✈️ ${t('events.types.AWAY_GAME')}`}
                    {' · '}
                    {pick(event.group, 'name')}
                  </p>
                  {event.type === 'AWAY_GAME' && gamesView === 'upcoming' ? (
                    <p className="small" style={{ margin: '4px 0 0' }}>
                      🚌 {event.rideTime ? t('admin.events.rideLeaves', { time: event.rideTime }) : t('admin.events.noRideTime')}
                      {event.rideLocationHe ? ` · ${event.rideLocationHe}` : ''}
                      <br />
                      {event.rides?.[0]?.choice === 'RIDE'
                        ? `✅ ${t('player.rideYes')}`
                        : event.rides?.[0]?.choice === 'SELF'
                          ? `🚗 ${t('player.rideSelf')}`
                          : `⏳ ${t('player.rideUnknown')}`}
                    </p>
                  ) : null}
                </div>
                <div style={{ textAlign: 'end', whiteSpace: 'nowrap' }}>
                  {gamesView === 'past' ? (
                    <div style={{ marginBottom: 4 }}>
                      <GameScore ours={event.ourScore} theirs={event.theirScore} />
                    </div>
                  ) : null}
                  <div>{date(event.date)}</div>
                  <div className="muted small">{event.time}</div>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="card">
            <Empty icon="🏆" title={gamesView === 'upcoming' ? t('player.noGames') : t('player.noPastGames')} />
          </div>
        )}
      </section>
      ) : null}

      {tab === 'homework' && data.teams.length > 0 ? (
        <section style={{ marginTop: 20 }}>
          <h3>{t('homework.title')}</h3>
          <p className="small muted" style={{ marginTop: 0 }}>
            {t('player.homeworkHint')}
          </p>
          {cheer ? (
            <div style={{ marginBottom: 12 }}>
              <Alert kind="success">{cheer}</Alert>
            </div>
          ) : null}
          {toggleHomework.error ? <ErrorNote error={toggleHomework.error} /> : null}
          {homework.isLoading ? (
            <Loading />
          ) : homework.isError ? (
            <ErrorNote error={homework.error} />
          ) : (
            <HomeworkList
              single
              items={homework.data ?? []}
              busy={homeworkBusy}
              onToggle={(item, child, done) => {
                setCheer(null);
                setConfirm({ homework: item, childId: child.id, done });
              }}
            />
          )}
        </section>
      ) : null}

      {tab === 'home' ? (
      <>
      <section style={{ marginTop: 20 }}>
        <h3>{t('player.myAttendance')}</h3>
        <div className="grid grid-4">
          <Stat label={t('admin.attendance.present')} value={data.attendance.present} tone="green" />
          <Stat label={t('admin.attendance.absent')} value={data.attendance.absent} />
          <Stat label={t('common.total')} value={data.attendance.total} />
          <Stat
            label={t('admin.attendance.rate')}
            value={data.attendance.rate === null ? '—' : `${data.attendance.rate}%`}
          />
        </div>
      </section>

      {data.teams.length > 0 ? (
        <section style={{ marginTop: 20 }}>
          <h3>{t('player.myTeam')}</h3>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            {data.teams.map((team) => (
              <button
                key={team.id}
                type="button"
                className={`child-chip${openTeam === team.id ? ' active' : ''}`}
                onClick={() => setOpenTeam(openTeam === team.id ? null : team.id)}
              >
                {pick(team, 'name')}
              </button>
            ))}
          </div>

          {openTeam && roster.isLoading ? <Loading /> : null}
          {openTeam && roster.data ? (
            <div className="card">
              {roster.data.coachName ? (
                <p className="muted small" style={{ marginTop: 0 }}>
                  {t('player.coach')}: {roster.data.coachName}
                </p>
              ) : null}
              {roster.data.leagueUrl ? (
                <p style={{ marginTop: 0 }}>
                  <LeagueLink url={roster.data.leagueUrl} />
                </p>
              ) : null}
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                {roster.data.roster.map((mate) => (
                  <div key={mate.id} className="row" style={{ gap: 6, alignItems: 'center' }}>
                    {mate.photoUrl ? (
                      <img
                        src={mate.photoUrl}
                        alt=""
                        style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
                      />
                    ) : null}
                    <span className={mate.id === data.child.id ? 'badge badge-green' : undefined}>
                      {mate.firstName} {mate.lastName}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}
      </>
      ) : null}

      {confirm ? (
        <ConfirmDialog
          title={confirm.done ? t('player.confirmDoneTitle') : t('player.confirmUndoTitle')}
          message={confirm.done ? t('player.confirmDone', { title: confirm.homework.title }) : t('player.confirmUndo', { title: confirm.homework.title })}
          confirmLabel={confirm.done ? t('player.confirmDoneButton') : t('player.confirmUndoButton')}
          cancelLabel={t('common.cancel')}
          busy={toggleHomework.isPending}
          onConfirm={() =>
            toggleHomework.mutate({ homeworkId: confirm.homework.id, childId: confirm.childId, done: confirm.done, title: confirm.homework.title })
          }
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </Page>
  );
}
