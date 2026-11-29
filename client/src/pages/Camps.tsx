import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { FamilyCamp, FamilyCampsResponse } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Alert, Badge, ConfirmDialog, Empty, ErrorNote, Loading } from '../components/ui';
import { toast } from '../context/ToastContext';
import { PaymentInstructions } from '../components/PaymentInstructions';
import { CAMP_ICON } from './admin/Camps';

/**
 * Camps, for a family: what is on, tick the children, one button.
 *
 * Every camp card answers the parent's three questions in order — when and
 * where, how much, and is my child in — and the total (sibling discount
 * included) is worked out before they press anything.
 */
export function CampsPage() {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: ['camps'], queryFn: () => api.get<FamilyCampsResponse>('/camps') });

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorNote error={query.error} />;
  const data = query.data!;

  return (
    // Inside the page frame like every other parent tab, not flush to the screen edge.
    <div className="page"><div className="container stack">
      <div>
        <h2 style={{ margin: 0 }}>🏕️ {t('camps.title')}</h2>
        <p className="small muted" style={{ margin: '4px 0 0' }}>
          {t('camps.subtitle')}
        </p>
      </div>

      {data.camps.length === 0 ? (
        <div className="card">
          <Empty icon="🏕️" title={t('camps.noneForFamily')} />
        </div>
      ) : (
        <div className="camp-grid">
          {data.camps.map((camp) => (
            <CampCard key={camp.id} camp={camp} kids={data.children} />
          ))}
        </div>
      )}

      {data.camps.some((c) => c.registrations.some((r) => r.status !== 'CANCELLED' && r.paidAmount < r.price)) ? (
        <>
          <Alert kind="info">{t('camps.howToPay')}</Alert>
          <PaymentInstructions />
        </>
      ) : null}
    </div></div>
  );
}

function CampCard({ camp, kids }: { camp: FamilyCamp; kids: FamilyCampsResponse['children'] }) {
  const { t } = useTranslation();
  const { money, date, pick, grade } = useLocalized();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  /// The step waiting for "are you sure".
  const [ask, setAsk] = useState<{ title: string; message: string; confirm: string; run: () => void; danger?: boolean } | null>(null);

  const live = camp.registrations.filter((r) => r.status === 'PENDING' || r.status === 'CONFIRMED');
  const declined = (childId: string) => camp.registrations.some((r) => r.childId === childId && r.status === 'DECLINED');
  const regOf = (childId: string) => live.find((r) => r.childId === childId);

  // First child of the family full price, every further one less the sibling discount.
  const total = picked.reduce((sum, _id, i) => sum + Math.max(0, camp.price - (live.length + i > 0 ? camp.siblingDiscount : 0)), 0);

  const register = useMutation({
    mutationFn: () => api.post(`/camps/${camp.id}/register`, { childIds: picked }),
    onSuccess: () => {
      setPicked([]);
      setDone(true);
      setAsk(null);
      toast().success(t('camps.registeredDone'));
      void queryClient.invalidateQueries({ queryKey: ['camps'] });
    },
    onError: () => setAsk(null),
  });
  const decline = useMutation({
    mutationFn: (childId: string) => api.post(`/camps/${camp.id}/decline`, { childId }),
    onSuccess: (_data, childId) => {
      setAsk(null);
      setPicked((prev) => prev.filter((id) => id !== childId));
      void queryClient.invalidateQueries({ queryKey: ['camps'] });
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.delete(`/camps/registrations/${id}`),
    onSuccess: () => {
      setAsk(null);
      void queryClient.invalidateQueries({ queryKey: ['camps'] });
    },
  });

  const full = camp.spotsLeft <= 0;

  return (
    <div className="card camp-card">
      <div>
        <div className="small muted">
          {CAMP_ICON[camp.kind]} {t(`camps.kind.${camp.kind}`)} · {camp.sport ? `${camp.sport.icon} ${pick(camp.sport, 'name')}` : `🏟️ ${t('camps.wholeClub')}`}
        </div>
        <div className="strong" style={{ fontSize: '1.1rem' }}>
          {camp.nameHe}
        </div>
      </div>

      <div className="camp-facts small">
        <span>📅 <span className="num">{date(camp.startDate)} – {date(camp.endDate)}</span></span>
        <span>🕗 <span className="num" dir="ltr">{camp.dailyStart}–{camp.dailyEnd}</span></span>
        <span>📍 {camp.locationHe}</span>
        <span>
          💰 <span className="strong">{money(camp.price)}</span>
          {camp.siblingDiscount > 0 ? ` · ${t('camps.siblingLong', { amount: money(camp.siblingDiscount) })}` : ''}
        </span>
        <span>🎒 {camp.grades.length ? camp.grades.map(grade).join(', ') : t('camps.allGrades')}</span>
      </div>

      {camp.descriptionHe ? <p className="small" style={{ margin: 0 }}>{camp.descriptionHe}</p> : null}

      {done ? <Alert kind="success">{t('camps.registeredDone')}</Alert> : null}
      {register.isError ? <ErrorNote error={register.error} /> : null}
      {withdraw.isError ? <ErrorNote error={withdraw.error} /> : null}
      {decline.isError ? <ErrorNote error={decline.error} /> : null}

      <div className="stack" style={{ gap: 6 }}>
        <div className="small strong">{t('camps.yourChildren')}</div>
        {kids.length === 0 ? <span className="small muted">{t('camps.noChildren')}</span> : null}
        {kids.map((kid) => {
          const reg = regOf(kid.id);
          const eligible = camp.eligibleChildIds.includes(kid.id);
          if (reg) {
            return (
              <div key={kid.id} className="kid-row is-in">
                <span>
                  ✓ {kid.firstName} <span className="muted small">{t('camps.signedUp')}</span>
                </span>
                <span className="row" style={{ gap: 6 }}>
                  {reg.status === 'CONFIRMED' ? <Badge tone="green">{t('camps.status.CONFIRMED')}</Badge> : <Badge tone="warning">{t('camps.status.PENDING')}</Badge>}
                  <span className="small num">
                    {reg.paidAmount >= reg.price ? `✓ ${t('camps.paid')}` : t('camps.toPay', { amount: money(reg.price - reg.paidAmount) })}
                  </span>
                  {reg.paidAmount === 0 ? (
                    <button
                      type="button"
                      className="drill-link small"
                      disabled={withdraw.isPending}
                      onClick={() =>
                        setAsk({
                          title: t('camps.withdrawTitle'),
                          message: t('camps.withdrawConfirm', { name: kid.firstName, camp: camp.nameHe }),
                          confirm: t('camps.withdrawButton'),
                          danger: true,
                          run: () => withdraw.mutate(reg.id),
                        })
                      }
                    >
                      {t('camps.withdraw')}
                    </button>
                  ) : null}
                </span>
              </div>
            );
          }
          if (!eligible) {
            return (
              <div key={kid.id} className="kid-row is-muted">
                <span>{kid.firstName}</span>
                <span className="small muted">{t('camps.notForGrade', { grade: grade(kid.grade) })}</span>
              </div>
            );
          }
          const checked = picked.includes(kid.id);
          const saidNo = declined(kid.id);
          return (
            <div key={kid.id} className={`kid-row is-pick${checked ? ' is-checked' : ''}${saidNo ? ' is-declined' : ''}`}>
              <label className="row" style={{ gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!camp.registrationOpen || full}
                  onChange={() => setPicked((prev) => (checked ? prev.filter((id) => id !== kid.id) : [...prev, kid.id]))}
                />
                {kid.firstName} <span className="small muted">· {grade(kid.grade)}</span>
              </label>
              {saidNo ? (
                <span className="small muted">❌ {t('camps.youDeclined')}</span>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={decline.isPending}
                  onClick={() =>
                    setAsk({
                      title: t('camps.declineTitle'),
                      message: t('camps.declineConfirm', { name: kid.firstName, camp: camp.nameHe }),
                      confirm: t('camps.declineButton'),
                      run: () => decline.mutate(kid.id),
                    })
                  }
                >
                  {t('camps.notInterested')}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ marginTop: 'auto' }}>
        {!camp.registrationOpen ? (
          <Badge>{t('camps.closed')}</Badge>
        ) : full ? (
          <Badge tone="danger">{t('camps.full')}</Badge>
        ) : (
          <>
            <div className="small muted" style={{ marginBottom: 6 }}>
              {t('camps.spotsLeft', { count: camp.spotsLeft })}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-block"
              disabled={picked.length === 0 || register.isPending}
              onClick={() =>
                setAsk({
                  title: t('camps.registerTitle'),
                  message: t('camps.registerConfirm', {
                    names: kids.filter((k) => picked.includes(k.id)).map((k) => k.firstName).join(' ו'),
                    camp: camp.nameHe,
                    total: money(total),
                  }),
                  confirm: t('camps.registerYes'),
                  run: () => register.mutate(),
                })
              }
            >
              {picked.length === 0
                ? t('camps.pickChildren')
                : t('camps.registerButton', { count: picked.length, total: money(total) })}
            </button>
          </>
        )}
      </div>

      {ask ? (
        <ConfirmDialog
          title={ask.title}
          message={ask.message}
          confirmLabel={ask.confirm}
          cancelLabel={t('common.cancel')}
          danger={ask.danger}
          busy={register.isPending || decline.isPending || withdraw.isPending}
          onConfirm={ask.run}
          onCancel={() => setAsk(null)}
        />
      ) : null}
    </div>
  );
}
