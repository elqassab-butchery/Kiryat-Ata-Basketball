import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import { GRADES, type AdminCamp, type CampInvitee, type CampKind, type Grade } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useLocalized } from '../../hooks/useLocalized';
import { useSport } from '../../hooks/useSport';
import { DrillStat } from './ClubDrill';
import { Alert, Badge, ConfirmDialog, Empty, ErrorNote, Field, Loading, Modal, ProgressBar, Stat, toLocalPhone } from '../../components/ui';

/**
 * Camps (מחנות) — Passover, summer, anything else.
 *
 * A new camp starts from a template, so the usual case is "pick Passover,
 * check the dates, save". Each camp is a card with its head-count and money;
 * its sign-ups open in a window where every action is one button.
 */

export const CAMP_ICON: Record<CampKind, string> = { PASSOVER: '🌸', SUMMER: '☀️', OTHER: '🏕️' };

/// Rough holiday dates for the templates; always shown for the admin to check.
const PASSOVER_DAYS: [string, string][] = [
  ['2027-04-25', '2027-04-27'],
  ['2028-04-12', '2028-04-14'],
];

function iso(d: Date) {
  return d.toISOString().slice(0, 10);
}

interface Draft {
  sportId: string;
  kind: CampKind;
  nameHe: string;
  descriptionHe: string;
  startDate: string;
  endDate: string;
  dailyStart: string;
  dailyEnd: string;
  locationHe: string;
  price: string;
  siblingDiscount: string;
  capacity: string;
  grades: Grade[];
  registrationOpen: boolean;
  invite: boolean;
}

function template(kind: CampKind, sportId: string): Draft {
  const now = new Date();
  const base: Draft = {
    sportId,
    kind,
    nameHe: '',
    descriptionHe: '',
    startDate: '',
    endDate: '',
    dailyStart: '08:00',
    dailyEnd: '13:00',
    locationHe: 'מרכז הספורט, קריית אתא',
    price: '',
    siblingDiscount: '50',
    capacity: '60',
    grades: [],
    registrationOpen: true,
    invite: true,
  };
  if (kind === 'PASSOVER') {
    const next = PASSOVER_DAYS.find(([start]) => start > iso(now));
    return { ...base, nameHe: `מחנה פסח ${next ? next[0].slice(0, 4) : now.getFullYear()}`, startDate: next?.[0] ?? '', endDate: next?.[1] ?? '', price: '450' };
  }
  if (kind === 'SUMMER') {
    const year = now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear();
    return { ...base, nameHe: `מחנה קיץ ${year}`, startDate: `${year}-07-04`, endDate: `${year}-07-22`, dailyEnd: '14:00', price: '1650', siblingDiscount: '150', capacity: '120' };
  }
  return base;
}

export function AdminCamps() {
  const { t } = useTranslation();
  const { money, date, pick, grade } = useLocalized();
  const { sports } = useSport();
  const { isSuperAdmin } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [openCamp, setOpenCamp] = useState<{ camp: AdminCamp; filter: RegFilter } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AdminCamp | null>(null);
  /// A headline tile was clicked with several camps on screen: pick which camp.
  const [picking, setPicking] = useState<RegFilter | null>(null);

  const camps = useQuery({ queryKey: ['admin-camps'], queryFn: () => api.get<AdminCamp[]>('/admin/camps') });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-camps'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-club-overview'] });
  };

  const toggleOpen = useMutation({
    mutationFn: (camp: AdminCamp) => api.put(`/admin/camps/${camp.id}`, { registrationOpen: !camp.registrationOpen }),
    onSuccess: refresh,
  });
  const invite = useMutation({
    mutationFn: (camp: AdminCamp) => api.post<{ families: number; children: number }>(`/admin/camps/${camp.id}/invite`, {}),
    onSuccess: (data) => {
      setNotice(t('camps.invitesSent', data));
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (camp: AdminCamp) => api.delete(`/admin/camps/${camp.id}`),
    onSuccess: () => {
      setRemoving(null);
      refresh();
    },
  });

  if (camps.isLoading) return <Loading />;
  if (camps.isError) return <ErrorNote error={camps.error} />;
  const list = camps.data ?? [];
  /// A headline figure opens the people behind it — straight into the camp when
  /// there is one, through a short camp list when there are several.
  const openFigure = (filter: RegFilter) => (list.length === 1 ? setOpenCamp({ camp: list[0], filter }) : setPicking(filter));
  const sportName = (id: string | null) => {
    const s = sports.find((x) => x.id === id);
    return s ? `${s.icon} ${pick(s, 'name')}` : `🏟️ ${t('camps.wholeClub')}`;
  };

  return (
    <div className="stack">
      <div className="row-between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>🏕️ {t('camps.adminTitle')}</h2>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {t('camps.adminSubtitle')}
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setChoosing(true)}>
          + {t('camps.new')}
        </button>
      </div>

      {list.length > 0 ? (
        <div className="grid grid-4">
          <DrillStat onClick={() => openFigure('all')} icon="🏕️" label={t('camps.kpi.camps')} value={list.length} hint={t('camps.kpi.open', { count: list.filter((c) => c.registrationOpen).length })} />
          <DrillStat
            onClick={() => openFigure('registered')}
            icon="✅"
            label={t('camps.kpi.registered')}
            value={list.reduce((sum, c) => sum + c.registered, 0)}
            hint={t('camps.kpi.ofPlaces', { count: list.reduce((sum, c) => sum + c.capacity, 0) })}
            tone="green"
          />
          <DrillStat
            onClick={() => openFigure('none')}
            icon="⏳"
            label={t('camps.kpi.noAnswer')}
            value={list.reduce((sum, c) => sum + c.noAnswer, 0)}
            hint={t('camps.kpi.invited', { count: list.reduce((sum, c) => sum + c.invited, 0) })}
          />
          <DrillStat
            onClick={() => openFigure('unpaid')}
            icon="💰"
            label={t('camps.kpi.collected')}
            value={money(list.reduce((sum, c) => sum + c.collected, 0))}
            hint={t('camps.kpi.ofBilled', { amount: money(list.reduce((sum, c) => sum + c.billed, 0)) })}
          />
        </div>
      ) : null}

      {notice ? <Alert kind="success">{notice}</Alert> : null}
      {invite.isError ? <ErrorNote error={invite.error} /> : null}

      {list.length === 0 ? (
        <div className="card">
          <Empty
            icon="🏕️"
            title={t('camps.none')}
            action={
              <button type="button" className="btn btn-primary" onClick={() => setChoosing(true)}>
                + {t('camps.new')}
              </button>
            }
          />
        </div>
      ) : (
        <div className="camp-grid">
          {list.map((camp) => (
            <div key={camp.id} className="card camp-card">
              <div className="row-between" style={{ alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div className="small muted">
                    {CAMP_ICON[camp.kind]} {t(`camps.kind.${camp.kind}`)}
                    {sports.length > 1 ? ` · ${sportName(camp.sportId)}` : ''}
                  </div>
                  <button
                    type="button"
                    className="drill-link strong"
                    style={{ fontSize: '1.08rem' }}
                    onClick={() => setOpenCamp({ camp, filter: 'all' })}
                  >
                    {camp.nameHe} ‹
                  </button>
                </div>
                {camp.registrationOpen ? <Badge tone="green">{t('camps.open')}</Badge> : <Badge>{t('camps.closed')}</Badge>}
              </div>

              <div className="camp-facts small">
                <span>📅 <span className="num">{date(camp.startDate)} – {date(camp.endDate)}</span></span>
                <span>🕗 <span className="num" dir="ltr">{camp.dailyStart}–{camp.dailyEnd}</span></span>
                <span>📍 {camp.locationHe}</span>
                <span>💰 {money(camp.price)}{camp.siblingDiscount > 0 ? ` · ${t('camps.siblingShort', { amount: money(camp.siblingDiscount) })}` : ''}</span>
                <span>🎒 {camp.grades.length ? camp.grades.map(grade).join(', ') : t('camps.allGrades')}</span>
              </div>

              <div className="invite-box">
                <div className="row-between small" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <span className="strong">📨 {t('camps.invitedN', { count: camp.invited })}</span>
                  <span className="muted">{camp.invitedAt ? t('camps.invitedOn', { date: date(camp.invitedAt) }) : t('camps.notInvitedYet')}</span>
                </div>
                <div className="invite-counts">
                  <button type="button" className="invite-count is-yes" onClick={() => setOpenCamp({ camp, filter: 'registered' })}>
                    <span className="num">{camp.invitedRegistered}</span>✅ {t('camps.answer.registered')}
                  </button>
                  <button type="button" className="invite-count is-none" onClick={() => setOpenCamp({ camp, filter: 'none' })}>
                    <span className="num">{camp.noAnswer}</span>⏳ {t('camps.answer.none')}
                  </button>
                  <button type="button" className="invite-count is-no" onClick={() => setOpenCamp({ camp, filter: 'declined' })}>
                    <span className="num">{camp.invitedDeclined}</span>❌ {t('camps.answer.declined')}
                  </button>
                </div>
                {camp.registrationOpen && camp.noAnswer > 0 ? (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={invite.isPending} onClick={() => invite.mutate(camp)}>
                    📨 {camp.invitedAt ? t('camps.remind', { count: camp.noAnswer }) : t('camps.sendInvite', { count: camp.invited })}
                  </button>
                ) : null}
              </div>

              <div>
                {/* The places and the money each open the children behind them. */}
                <button
                  type="button"
                  className="drill-link"
                  style={{ display: 'block', width: '100%', textAlign: 'start' }}
                  onClick={() => setOpenCamp({ camp, filter: 'registered' })}
                >
                  <div className="row-between small" style={{ marginBottom: 4 }}>
                    <span>{t('camps.registeredOf', { registered: camp.registered, capacity: camp.capacity })} ‹</span>
                    {camp.pending > 0 ? <Badge tone="warning">{t('camps.pendingN', { count: camp.pending })}</Badge> : null}
                  </div>
                  <ProgressBar value={camp.registered} max={Math.max(1, camp.capacity)} />
                </button>
                <button
                  type="button"
                  className="drill-link small num"
                  style={{ marginTop: 6, textAlign: 'start' }}
                  onClick={() => setOpenCamp({ camp, filter: 'unpaid' })}
                >
                  {t('camps.collectedOf', { collected: money(camp.collected), billed: money(camp.billed) })}
                  {camp.outstanding > 0 ? <span className="muted"> · {t('camps.leftToCollect', { amount: money(camp.outstanding) })}</span> : null}
                  {' ‹'}
                </button>
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpenCamp({ camp, filter: 'all' })}>
                  👥 {t('camps.invitees')}
                </button>
                {camp.canEdit ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setEditing({
                          id: camp.id,
                          draft: {
                            sportId: camp.sportId ?? '',
                            kind: camp.kind,
                            nameHe: camp.nameHe,
                            descriptionHe: camp.descriptionHe ?? '',
                            startDate: camp.startDate.slice(0, 10),
                            endDate: camp.endDate.slice(0, 10),
                            dailyStart: camp.dailyStart,
                            dailyEnd: camp.dailyEnd,
                            locationHe: camp.locationHe,
                            price: String(camp.price),
                            siblingDiscount: String(camp.siblingDiscount),
                            capacity: String(camp.capacity),
                            grades: camp.grades,
                            registrationOpen: camp.registrationOpen,
                            invite: false,
                          },
                        })
                      }
                    >
                      ✏️ {t('common.edit')}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleOpen.mutate(camp)}>
                      {camp.registrationOpen ? `🔒 ${t('camps.closeReg')}` : `🔓 ${t('camps.openReg')}`}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoving(camp)}>
                      🗑
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {choosing ? (
        <Modal title={t('camps.chooseTemplate')} onClose={() => setChoosing(false)}>
          <div className="choice-row">
            {(['PASSOVER', 'SUMMER', 'OTHER'] as CampKind[]).map((kind) => (
              <button
                key={kind}
                type="button"
                className="choice"
                onClick={() => {
                  setChoosing(false);
                  setEditing({ id: null, draft: template(kind, '') });
                }}
              >
                <span style={{ fontSize: '1.8rem' }}>{CAMP_ICON[kind]}</span>
                <span className="strong">{t(`camps.kind.${kind}`)}</span>
                <span className="small muted">{t(`camps.templateHint.${kind}`)}</span>
              </button>
            ))}
          </div>
        </Modal>
      ) : null}

      {editing ? (
        <CampForm
          id={editing.id}
          initial={editing.draft}
          canPickSport={isSuperAdmin && sports.length > 1}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}

      {picking ? (
        <Modal title={t('camps.pickCamp')} onClose={() => setPicking(null)}>
          <div className="stack" style={{ gap: 8 }}>
            {list.map((camp) => (
              <button
                key={camp.id}
                type="button"
                className="card row-between drill-link"
                style={{ textAlign: 'start', width: '100%' }}
                onClick={() => {
                  setPicking(null);
                  setOpenCamp({ camp, filter: picking });
                }}
              >
                <span>
                  {CAMP_ICON[camp.kind]} <strong>{camp.nameHe}</strong>
                  <span className="small muted"> · {date(camp.startDate)}</span>
                </span>
                <span className="small num">
                  {picking === 'registered'
                    ? `✅ ${camp.registered}`
                    : picking === 'none'
                      ? `⏳ ${camp.noAnswer}`
                      : picking === 'unpaid'
                        ? `💰 ${money(camp.outstanding)}`
                        : `👥 ${camp.invited}`}{' '}
                  ‹
                </span>
              </button>
            ))}
          </div>
        </Modal>
      ) : null}

      {openCamp ? <InviteesModal camp={openCamp.camp} initialFilter={openCamp.filter} onClose={() => setOpenCamp(null)} onChanged={refresh} /> : null}

      {removing ? (
        <ConfirmDialog
          title={t('camps.removeTitle')}
          message={removing.registered > 0 ? t('camps.removeArchive') : t('camps.removeConfirm', { name: removing.nameHe })}
          confirmLabel={t('common.delete')}
          cancelLabel={t('common.cancel')}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate(removing)}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </div>
  );
}

function CampForm({
  id,
  initial,
  canPickSport,
  onClose,
  onSaved,
}: {
  id: string | null;
  initial: Draft;
  canPickSport: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { pick, grade } = useLocalized();
  const { sports } = useSport();
  const [d, setD] = useState<Draft>(initial);
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  const ready = d.nameHe.trim().length >= 2 && d.startDate && d.endDate && d.endDate >= d.startDate && d.locationHe.trim().length >= 2 && Number(d.price) >= 0 && Number(d.capacity) > 0;

  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...(canPickSport ? { sportId: d.sportId || null } : {}),
        kind: d.kind,
        nameHe: d.nameHe.trim(),
        descriptionHe: d.descriptionHe.trim() || null,
        startDate: d.startDate,
        endDate: d.endDate,
        dailyStart: d.dailyStart,
        dailyEnd: d.dailyEnd,
        locationHe: d.locationHe.trim(),
        price: Number(d.price) || 0,
        siblingDiscount: Number(d.siblingDiscount) || 0,
        capacity: Number(d.capacity) || 1,
        grades: d.grades,
        registrationOpen: d.registrationOpen,
        ...(id ? {} : { invite: d.invite && d.registrationOpen }),
      };
      return id ? api.put(`/admin/camps/${id}`, body) : api.post('/admin/camps', body);
    },
    onSuccess: onSaved,
  });

  return (
    <Modal
      wide
      title={`${CAMP_ICON[d.kind]} ${id ? t('camps.editTitle') : t('camps.newTitle', { kind: t(`camps.kind.${d.kind}`) })}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </button>
        </>
      }
    >
      {save.isError ? <ErrorNote error={save.error} /> : null}
      {!id && d.kind === 'PASSOVER' ? (
        <div style={{ marginBottom: 12 }}>
          <Alert kind="info">{t('camps.checkDates')}</Alert>
        </div>
      ) : null}

      <div className="grid grid-2">
        <Field label={t('camps.name')}>
          <input className="input" value={d.nameHe} onChange={(e) => set({ nameHe: e.target.value })} autoFocus />
        </Field>
        {canPickSport ? (
          <Field label={t('camps.forWhom')}>
            <select className="select" value={d.sportId} onChange={(e) => set({ sportId: e.target.value })}>
              <option value="">🏟️ {t('camps.wholeClub')}</option>
              {sports.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.icon} {pick(s, 'name')}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Field label={t('camps.startDate')}>
          <input className="input" type="date" value={d.startDate} onChange={(e) => set({ startDate: e.target.value })} />
        </Field>
        <Field label={t('camps.endDate')}>
          <input className="input" type="date" value={d.endDate} min={d.startDate} onChange={(e) => set({ endDate: e.target.value })} />
        </Field>
        <Field label={t('camps.dailyStart')}>
          <input className="input" type="time" value={d.dailyStart} onChange={(e) => set({ dailyStart: e.target.value })} />
        </Field>
        <Field label={t('camps.dailyEnd')}>
          <input className="input" type="time" value={d.dailyEnd} onChange={(e) => set({ dailyEnd: e.target.value })} />
        </Field>
        <Field label={t('camps.location')}>
          <input className="input" value={d.locationHe} onChange={(e) => set({ locationHe: e.target.value })} />
        </Field>
        <Field label={t('camps.capacity')}>
          <input className="input num" type="number" min={1} value={d.capacity} onChange={(e) => set({ capacity: e.target.value })} />
        </Field>
        <Field label={t('camps.price')}>
          <input className="input num" type="number" min={0} value={d.price} onChange={(e) => set({ price: e.target.value })} />
        </Field>
        <Field label={t('camps.siblingDiscount')}>
          <input className="input num" type="number" min={0} value={d.siblingDiscount} onChange={(e) => set({ siblingDiscount: e.target.value })} />
        </Field>
      </div>

      <Field label={t('camps.grades')}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className={`child-chip${d.grades.length === 0 ? ' active' : ''}`} onClick={() => set({ grades: [] })}>
            {t('camps.allGrades')}
          </button>
          {GRADES.map((g) => (
            <button
              key={g}
              type="button"
              className={`child-chip${d.grades.includes(g) ? ' active' : ''}`}
              onClick={() => set({ grades: d.grades.includes(g) ? d.grades.filter((x) => x !== g) : [...d.grades, g] })}
            >
              {grade(g)}
            </button>
          ))}
        </div>
      </Field>

      <Field label={t('camps.description')}>
        <textarea className="textarea" rows={3} value={d.descriptionHe} onChange={(e) => set({ descriptionHe: e.target.value })} placeholder={t('camps.descriptionPlaceholder')} />
      </Field>

      <label className="checkbox-row">
        <input type="checkbox" checked={d.registrationOpen} onChange={(e) => set({ registrationOpen: e.target.checked })} />
        <span>{t('camps.registrationOpenLabel')}</span>
      </label>
      {!id ? (
        <label className="checkbox-row">
          <input type="checkbox" checked={d.invite} disabled={!d.registrationOpen} onChange={(e) => set({ invite: e.target.checked })} />
          <span>📨 {t('camps.inviteOnCreate')}</span>
        </label>
      ) : null}
    </Modal>
  );
}

type RegFilter = 'all' | 'registered' | 'none' | 'declined' | 'unpaid';

/// Every child the camp is for, and where each stands — with the one action each needs.
function InviteesModal({ camp, initialFilter, onClose, onChanged }: { camp: AdminCamp; initialFilter: RegFilter; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const { money, grade, date } = useLocalized();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<RegFilter>(initialFilter);
  const [search, setSearch] = useState('');
  /// Every change to a child's place asks first.
  const [ask, setAsk] = useState<{ title: string; message: string; confirm: string; run: () => void; danger?: boolean } | null>(null);

  const query = useQuery({
    queryKey: ['admin-camp-regs', camp.id],
    queryFn: () => api.get<{ invitedAt: string | null; rows: CampInvitee[] }>(`/admin/camps/${camp.id}/registrations`),
  });
  const done = () => {
    setAsk(null);
    void queryClient.invalidateQueries({ queryKey: ['admin-camp-regs', camp.id] });
    onChanged();
  };
  const update = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.patch(`/admin/camp-registrations/${id}`, body),
    onSuccess: done,
    onError: () => setAsk(null),
  });
  const record = useMutation({
    mutationFn: ({ childId, status }: { childId: string; status: 'CONFIRMED' | 'DECLINED' }) => api.post(`/admin/camps/${camp.id}/registrations`, { childId, status }),
    onSuccess: done,
    onError: () => setAsk(null),
  });

  const rows = query.data?.rows ?? [];
  const counts = {
    all: rows.length,
    registered: rows.filter((r) => r.state === 'REGISTERED').length,
    none: rows.filter((r) => r.state === 'NO_ANSWER').length,
    declined: rows.filter((r) => r.state === 'DECLINED').length,
    unpaid: rows.filter((r) => r.state === 'REGISTERED' && r.registration && r.registration.paidAmount < r.registration.price).length,
  };
  const needle = search.trim().toLowerCase();
  const shown = rows
    .filter((r) =>
      filter === 'registered'
        ? r.state === 'REGISTERED'
        : filter === 'none'
          ? r.state === 'NO_ANSWER'
          : filter === 'declined'
            ? r.state === 'DECLINED'
            : filter === 'unpaid'
              ? r.state === 'REGISTERED' && r.registration!.paidAmount < r.registration!.price
              : true
    )
    .filter((r) => !needle || `${r.child.firstName} ${r.child.lastName}`.toLowerCase().includes(needle) || r.parent.fullName.toLowerCase().includes(needle) || r.parent.phone.includes(needle));

  const STATE: Record<CampInvitee['state'], { icon: string; tone: 'green' | 'warning' | 'danger' | 'neutral' }> = {
    REGISTERED: { icon: '✅', tone: 'green' },
    NO_ANSWER: { icon: '⏳', tone: 'warning' },
    DECLINED: { icon: '❌', tone: 'danger' },
    CANCELLED: { icon: '↩️', tone: 'neutral' },
  };

  return (
    <Modal wide="xl" title={`${CAMP_ICON[camp.kind]} ${camp.nameHe}`} onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        {query.data?.invitedAt ? t('camps.invitedOn', { date: date(query.data.invitedAt) }) : t('camps.notInvitedYet')} · {t('camps.registeredOf', { registered: camp.registered, capacity: camp.capacity })}
      </p>

      <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {(['all', 'registered', 'none', 'declined', 'unpaid'] as RegFilter[]).map((f) => (
          <button key={f} type="button" className={`child-chip${filter === f ? ' active' : ''}`} onClick={() => setFilter(f)}>
            {t(`camps.filter.${f}`)} <span className="chip-count">{counts[f]}</span>
          </button>
        ))}
        <input className="input" type="search" style={{ flex: '1 1 180px' }} placeholder={t('admin.club.drill.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {update.isError ? <ErrorNote error={update.error} /> : null}
      {record.isError ? <ErrorNote error={record.error} /> : null}

      {query.isLoading ? (
        <Loading />
      ) : shown.length === 0 ? (
        <Empty icon="👥" title={rows.length === 0 ? t('camps.noAudience') : t('common.noResults')} />
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          {shown.map((r) => {
            const reg = r.registration;
            const paidFull = reg ? reg.paidAmount >= reg.price : false;
            const state = STATE[r.state];
            return (
              <div key={r.child.id} className={`reg-row is-${r.state.toLowerCase()}`}>
                <div className="reg-who">
                  <div className="strong">
                    {r.child.firstName} {r.child.lastName} <span className="small muted">· {grade(r.child.grade)}</span>
                    {r.child.medicalNotes ? <span title={r.child.medicalNotes}> ⚕️</span> : null}
                  </div>
                  <div className="small">
                    {r.parent.fullName} ·{' '}
                    <a className="num" href={`tel:${r.parent.phone}`}>
                      {toLocalPhone(r.parent.phone)}
                    </a>
                  </div>
                </div>
                <div className="reg-status">
                  <Badge tone={state.tone}>
                    {state.icon} {t(`camps.state.${r.state}`)}
                    {r.state === 'REGISTERED' && reg?.status === 'PENDING' ? ` · ${t('camps.status.PENDING')}` : ''}
                  </Badge>
                  {r.state === 'REGISTERED' && reg ? (
                    <div className="small num" style={{ marginTop: 4 }}>
                      {paidFull ? `✓ ${t('camps.paidFull', { amount: money(reg.price) })}` : t('camps.paidOf', { paid: money(reg.paidAmount), price: money(reg.price) })}
                    </div>
                  ) : null}
                </div>
                <div className="reg-actions">
                  {r.state === 'NO_ANSWER' || r.state === 'CANCELLED' ? (
                    <>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => setAsk({ title: t('camps.registerTitle'), message: t('camps.adminRegisterConfirm', { name: `${r.child.firstName} ${r.child.lastName}`, camp: camp.nameHe }), confirm: t('camps.registerYes'), run: () => record.mutate({ childId: r.child.id, status: 'CONFIRMED' }) })}>
                        ✅ {t('camps.registerChild')}
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsk({ title: t('camps.declineTitle'), message: t('camps.declineConfirm', { name: r.child.firstName, camp: camp.nameHe }), confirm: t('camps.declineButton'), run: () => record.mutate({ childId: r.child.id, status: 'DECLINED' }) })}>
                        ❌ {t('camps.markDeclined')}
                      </button>
                    </>
                  ) : r.state === 'DECLINED' ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsk({ title: t('camps.registerTitle'), message: t('camps.adminRegisterConfirm', { name: `${r.child.firstName} ${r.child.lastName}`, camp: camp.nameHe }), confirm: t('camps.registerYes'), run: () => record.mutate({ childId: r.child.id, status: 'CONFIRMED' }) })}>
                      ✅ {t('camps.registerAnyway')}
                    </button>
                  ) : reg ? (
                    <>
                      {reg.status === 'PENDING' ? (
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => setAsk({ title: t('camps.confirmTitle'), message: t('camps.confirmConfirm', { name: r.child.firstName, camp: camp.nameHe }), confirm: t('camps.confirm'), run: () => update.mutate({ id: reg.id, body: { status: 'CONFIRMED' } }) })}>
                          ✓ {t('camps.confirm')}
                        </button>
                      ) : null}
                      {!paidFull ? (
                        <button type="button" className="btn btn-green btn-sm" onClick={() => setAsk({ title: t('camps.paidTitle'), message: t('camps.paidConfirm', { name: r.child.firstName, amount: money(reg.price) }), confirm: t('camps.markPaid'), run: () => update.mutate({ id: reg.id, body: { paidAmount: reg.price } }) })}>
                          💰 {t('camps.markPaid')}
                        </button>
                      ) : (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsk({ title: t('camps.undoPaidTitle'), message: t('camps.undoPaidConfirm', { name: r.child.firstName }), confirm: t('camps.undoPaid'), danger: true, run: () => update.mutate({ id: reg.id, body: { paidAmount: 0 } }) })}>
                          {t('camps.undoPaid')}
                        </button>
                      )}
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsk({ title: t('camps.withdrawTitle'), message: t('camps.withdrawConfirm', { name: r.child.firstName, camp: camp.nameHe }), confirm: t('camps.withdrawButton'), danger: true, run: () => update.mutate({ id: reg.id, body: { status: 'CANCELLED' } }) })}>
                        {t('camps.cancel')}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ask ? (
        <ConfirmDialog
          title={ask.title}
          message={ask.message}
          confirmLabel={ask.confirm}
          cancelLabel={t('common.cancel')}
          danger={ask.danger}
          busy={update.isPending || record.isPending}
          onConfirm={ask.run}
          onCancel={() => setAsk(null)}
        />
      ) : null}
    </Modal>
  );
}
