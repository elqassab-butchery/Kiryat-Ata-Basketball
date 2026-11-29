import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { GameEvent } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { ErrorNote, Loading, Modal, toLocalPhone } from './ui';

/*
 * One away game's ride (הסעה) — shared by the admin's games screen and the
 * coach's: when and where it leaves, then the whole team in three groups —
 * in the ride (numbered, the headcount), not answered (with phones, to chase),
 * and coming on their own.
 */

interface RideKid {
  id: string;
  firstName: string;
  lastName: string;
  medicalNotes: string | null;
  parent: { fullName: string; phone: string };
  choice: 'RIDE' | 'SELF' | null;
  notes: string | null;
}

interface RideList {
  inRide: RideKid[];
  self: RideKid[];
  noAnswer: RideKid[];
}

type Game = Pick<GameEvent, 'id' | 'date' | 'time' | 'rideTime' | 'rideLocationHe' | 'locationHe' | 'opponentHe' | 'opponentAr' | 'group'>;

/// One away game's ride: who is on the bus, who comes alone, who has not answered.
export function RideListModal({ apiBase, game, onClose }: { apiBase: '/admin' | '/coach'; game: Game; onClose: () => void }) {
  const { t } = useTranslation();
  const { pick, date } = useLocalized();
  const [copied, setCopied] = useState(false);
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['ride-list', apiBase, game.id], queryFn: () => api.get<RideList>(`${apiBase}/events/${game.id}/ride-list`) });
  // Changing an answer: a family that called to say they changed their mind.
  const change = useMutation({
    meta: { silent: true },
    mutationFn: ({ childId, choice }: { childId: string; choice: 'RIDE' | 'SELF' | null }) =>
      api.put(`${apiBase}/events/${game.id}/ride/${childId}`, { choice }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ride-list', apiBase, game.id] });
      void queryClient.invalidateQueries({ queryKey: [apiBase === '/admin' ? 'admin-events' : 'coach-teams'] });
    },
  });
  const onChange = (childId: string, choice: 'RIDE' | 'SELF' | null) => change.mutate({ childId, choice });

  const copy = async () => {
    if (!list.data) return;
    const lines = [
      `🚌 ${t('admin.events.rideList')} — ${pick(game.group, 'name')} ${t('admin.events.vs')} ${pick(game, 'opponent') || ''}`,
      `${date(game.date)} · ${game.rideTime ? t('admin.events.rideLeaves', { time: game.rideTime }) : ''} ${game.rideLocationHe ?? ''}`.trim(),
      '',
      ...list.data.inRide.map((k, i) => `${i + 1}. ${k.firstName} ${k.lastName} — ${k.parent.fullName} ${toLocalPhone(k.parent.phone)}${k.notes ? ` (${k.notes})` : ''}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal title={`🚌 ${pick(game.group, 'name')} · ${t('admin.events.vs')} ${pick(game, 'opponent') || '—'}`} onClose={onClose} wide>
      <div className="ride-head">
        <div>
          <div className="small muted">{t('admin.events.departure')}</div>
          <div className="strong">
            {date(game.date)} · {game.rideTime ? <span dir="ltr">{game.rideTime}</span> : t('admin.events.noRideTime')}
          </div>
          {game.rideLocationHe ? <div className="small">📍 {game.rideLocationHe}</div> : null}
        </div>
        <div>
          <div className="small muted">{t('admin.events.game')}</div>
          <div className="strong">
            <span dir="ltr">{game.time}</span>
            {game.locationHe ? ` · ${game.locationHe}` : ''}
          </div>
        </div>
      </div>

      {list.isLoading ? (
        <Loading />
      ) : list.isError ? (
        <ErrorNote error={list.error} />
      ) : (
        <>
          <div className="ride-totals">
            <div className="ride-total is-in">
              <span className="ride-total-n num">{list.data!.inRide.length}</span>
              <span>✅ {t('admin.events.inRide')}</span>
            </div>
            <div className="ride-total is-self">
              <span className="ride-total-n num">{list.data!.self.length}</span>
              <span>🚗 {t('admin.events.self')}</span>
            </div>
            <div className={`ride-total is-none${list.data!.noAnswer.length ? ' has' : ''}`}>
              <span className="ride-total-n num">{list.data!.noAnswer.length}</span>
              <span>⏳ {t('admin.events.noAnswer')}</span>
            </div>
          </div>

          <p className="small muted" style={{ margin: '12px 0 0' }}>
            ✏️ {t('admin.events.editHint')}
          </p>
          {change.isError ? <ErrorNote error={change.error} /> : null}
          <RideGroup title={`✅ ${t('admin.events.inRide')}`} kids={list.data!.inRide} numbered onChange={onChange} busy={change.isPending} />
          <RideGroup title={`⏳ ${t('admin.events.noAnswer')}`} kids={list.data!.noAnswer} hint={t('admin.events.noAnswerHint')} onChange={onChange} busy={change.isPending} />
          <RideGroup title={`🚗 ${t('admin.events.self')}`} kids={list.data!.self} onChange={onChange} busy={change.isPending} />

          {list.data!.inRide.length > 0 ? (
            <button type="button" className="btn btn-ghost" onClick={() => void copy()} style={{ marginTop: 8 }}>
              📋 {copied ? t('admin.events.copied') : t('admin.events.copyList')}
            </button>
          ) : null}
        </>
      )}
    </Modal>
  );
}

function RideGroup({
  title,
  kids,
  numbered,
  hint,
  onChange,
  busy,
}: {
  title: string;
  kids: RideKid[];
  numbered?: boolean;
  hint?: string;
  onChange: (childId: string, choice: 'RIDE' | 'SELF' | null) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  if (kids.length === 0) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <div className="strong" style={{ marginBottom: 4 }}>
        {title} <span className="muted num">({kids.length})</span>
      </div>
      {hint ? <p className="small muted" style={{ margin: '0 0 6px' }}>{hint}</p> : null}
      <div className="ride-kids">
        {kids.map((k, i) => (
          <div key={k.id} className="ride-kid">
            <span>
              {numbered ? <span className="num muted">{i + 1}. </span> : null}
              <span className="strong">
                {k.firstName} {k.lastName}
              </span>
              {k.medicalNotes ? <span title={k.medicalNotes}> ⚕️</span> : null}
              {k.notes ? <span className="small muted"> · {k.notes}</span> : null}
            </span>
            <span className="small">
              {k.parent.fullName} ·{' '}
              <a className="num" href={`tel:${k.parent.phone}`}>
                {toLocalPhone(k.parent.phone)}
              </a>
            </span>
            <span className="ride-switch" role="group" aria-label={t('admin.events.changeAnswer')}>
              {(
                [
                  ['RIDE', `✅ ${t('admin.events.inRide')}`],
                  ['SELF', `🚗 ${t('admin.events.selfShort')}`],
                  [null, `⏳ ${t('admin.events.noAnswerShort')}`],
                ] as const
              ).map(([choice, label]) => (
                <button
                  key={String(choice)}
                  type="button"
                  className={`ride-switch-btn${k.choice === choice ? ' active' : ''}`}
                  aria-pressed={k.choice === choice}
                  disabled={busy || k.choice === choice}
                  onClick={() => onChange(k.id, choice)}
                >
                  {label}
                </button>
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
