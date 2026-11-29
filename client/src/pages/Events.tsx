import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { Child, GameEvent, RideChoice } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { ChildSwitcher } from '../components/ChildSwitcher';
import { GameScore } from '../components/GameScore';
import { Badge, Empty, ErrorNote, Loading } from '../components/ui';

/**
 * Every game of the parent's children — what is coming and what was played —
 * with the ride answer for each upcoming away game.
 */
export function EventsPage() {
  const { t } = useTranslation();
  const { pick, date } = useLocalized();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming');
  const [childId, setChildId] = useState<string | null>(null);

  const events = useQuery({
    queryKey: ['events'],
    queryFn: () => api.get<GameEvent[]>('/events'),
  });

  const children = useQuery({
    queryKey: ['children'],
    queryFn: () => api.get<Child[]>('/children'),
  });

  const setRide = useMutation({
    mutationFn: (payload: { eventId: string; childId: string; choice: RideChoice }) =>
      api.post(`/events/${payload.eventId}/ride`, { childId: payload.childId, choice: payload.choice }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['events'] }),
  });

  if (events.isLoading || children.isLoading) return <Loading />;
  if (events.isError) {
    return (
      <Page title={t('events.title')}>
        <ErrorNote error={events.error} />
      </Page>
    );
  }

  const myChildren = children.data ?? [];
  const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
  const isPast = (event: GameEvent) => new Date(event.date) < todayStart;

  /// Which of the parent's own children this event's group actually applies to.
  const relevantChildren = (event: GameEvent) =>
    myChildren.filter((child) =>
      child.enrollments?.some((e) => e.groupId === event.groupId && (e.status === 'ACTIVE' || e.status === 'PENDING'))
    );

  // Every game of every child; the filter narrows to one child.
  const all = (events.data ?? []).filter((event) => !childId || relevantChildren(event).some((c) => c.id === childId));
  const upcoming = all.filter((event) => !isPast(event));
  // Played games newest first: the one just played is the one asked about.
  const past = all.filter(isPast).reverse();
  const items = view === 'upcoming' ? upcoming : past;

  return (
    <Page title={t('events.title')} subtitle={t('events.subtitle')}>
      {myChildren.length > 1 ? (
        <div style={{ marginBottom: 16 }}>
          <ChildSwitcher children={myChildren} selectedId={childId} onSelect={setChildId} />
        </div>
      ) : null}

      <div className="tabs" style={{ marginBottom: 16 }}>
        <button type="button" className={`tab${view === 'upcoming' ? ' active' : ''}`} onClick={() => setView('upcoming')}>
          {t('events.upcomingTab')}
          {upcoming.length > 0 ? <span className="tab-count">{upcoming.length}</span> : null}
        </button>
        <button type="button" className={`tab${view === 'past' ? ' active' : ''}`} onClick={() => setView('past')}>
          {t('events.pastTab')}
          {past.length > 0 ? <span className="tab-count">{past.length}</span> : null}
        </button>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <Empty icon="🏀" title={view === 'upcoming' ? t('events.empty') : t('events.emptyPast')} />
        </div>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          {items.map((event) => {
            const kids = relevantChildren(event);
            const played = isPast(event);

            return (
              <article key={event.id} className="card" style={played ? { opacity: 0.85 } : undefined}>
                <div className="row-between" style={{ alignItems: 'flex-start' }}>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="dot" style={{ background: event.group?.color ?? 'var(--brand)' }} />
                    <div>
                      <div className="row" style={{ gap: 8 }}>
                        <Badge tone={event.type === 'HOME_GAME' ? 'green' : 'orange'}>
                          {t(`events.types.${event.type}`)}
                        </Badge>
                        <strong>{pick(event.group, 'name')}</strong>
                      </div>
                      <div className="small muted num" style={{ marginTop: 4 }}>
                        {date(event.date)} · {event.time}
                      </div>
                    </div>
                  </div>
                  {played ? (event.ourScore != null ? <GameScore ours={event.ourScore} theirs={event.theirScore} /> : <Badge tone="neutral">{t('events.played')}</Badge>) : null}
                </div>

                {kids.length > 0 ? (
                  <div className="small" style={{ marginTop: 8 }}>
                    <span className="muted">{t('events.whoPlays')}: </span>
                    <strong>{kids.map((c) => c.firstName).join(', ')}</strong>
                  </div>
                ) : null}

                <hr className="sep" />

                <div className="stack" style={{ gap: 6 }}>
                  {pick(event, 'opponent') ? (
                    <div className="small">
                      <span className="muted">{t('events.opponent')}: </span>
                      {pick(event, 'opponent')}
                    </div>
                  ) : null}
                  {pick(event, 'location') ? (
                    <div className="small">
                      <span className="muted">{t('events.location')}: </span>
                      {pick(event, 'location')}
                    </div>
                  ) : null}
                  {pick(event, 'notes') ? <div className="small muted">{pick(event, 'notes')}</div> : null}
                </div>

                {event.type === 'AWAY_GAME' && !played ? (
                  <div className="game-ride" style={{ marginTop: 12 }}>
                    <div className="small strong">
                      🚌 {event.rideTime ? t('admin.events.rideLeaves', { time: event.rideTime }) : t('admin.events.noRideTime')}
                      {pick(event, 'rideLocation') ? <span className="muted"> · {pick(event, 'rideLocation')}</span> : null}
                    </div>

                    {kids.map((child) => {
                      const mine = event.rides?.find((r) => r.childId === child.id);
                      return (
                        <div key={child.id} className="parent-ride">
                          <div className="small">
                            <span className="strong">{child.firstName}</span>{' '}
                            {mine ? (
                              <span className="muted">· {mine.choice === 'RIDE' ? t('events.answeredRide') : t('events.answeredSelf')}</span>
                            ) : (
                              <Badge tone="warning">⏳ {t('events.notAnswered')}</Badge>
                            )}
                          </div>
                          <div className="ride-switch">
                            <button
                              type="button"
                              className={`ride-switch-btn${mine?.choice === 'RIDE' ? ' active' : ''}`}
                              aria-pressed={mine?.choice === 'RIDE'}
                              disabled={setRide.isPending}
                              onClick={() => setRide.mutate({ eventId: event.id, childId: child.id, choice: 'RIDE' })}
                            >
                              ✅ {t('events.needsRide')}
                            </button>
                            <button
                              type="button"
                              className={`ride-switch-btn${mine?.choice === 'SELF' ? ' active' : ''}`}
                              aria-pressed={mine?.choice === 'SELF'}
                              disabled={setRide.isPending}
                              onClick={() => setRide.mutate({ eventId: event.id, childId: child.id, choice: 'SELF' })}
                            >
                              🚗 {t('events.comingAlone')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {kids.length > 0 ? <p className="small muted" style={{ margin: 0 }}>{t('events.canChange')}</p> : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </Page>
  );
}
