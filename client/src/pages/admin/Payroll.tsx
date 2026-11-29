import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { CoachPayType, PayrollResponse, PayrollRow } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { useSport } from '../../hooks/useSport';
import { Alert, Badge, ConfirmDialog, Empty, ErrorNote, Field, Loading, Modal, toLocalPhone } from '../../components/ui';
import { MONTHS_HE } from './Overview';
import { DonutCard, MonthlyBars } from '../../components/FinCharts';

/**
 * Coach salaries (שכר מאמנים), month by month.
 *
 * Laid out like a finance screen: four headline figures, salaries by month
 * beside how much of this month is paid, then one row per coach with a
 * status and the one action that row needs. A pencil inside the row edits
 * the rate or the amount; every change asks first. The filter shows what is
 * still owed by default — the question the screen is opened to answer.
 */
const METHODS = ['BANK_TRANSFER', 'CASH', 'CHECK', 'CREDIT_CARD', 'OTHER'] as const;
type Filter = 'due' | 'paid' | 'all';

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS_HE[m - 1]} ${y}`;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('');
}

export function AdminPayroll() {
  const { t } = useTranslation();
  const { money, date, pick } = useLocalized();
  const { sports } = useSport();
  const queryClient = useQueryClient();
  const [month, setMonth] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('due');
  const [rateFor, setRateFor] = useState<PayrollRow | null>(null);
  const [payFor, setPayFor] = useState<PayrollRow | null>(null);
  const [amountFor, setAmountFor] = useState<PayrollRow | null>(null);
  const [unpayFor, setUnpayFor] = useState<PayrollRow | null>(null);
  const [payAll, setPayAll] = useState(false);

  const query = useQuery({
    queryKey: ['admin-payroll', month],
    queryFn: () => api.get<PayrollResponse>('/admin/payroll', month ? { month } : {}),
  });
  const data = query.data;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-payroll'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-club-overview'] });
  };

  const unpay = useMutation({
    mutationFn: (row: PayrollRow) => api.post('/admin/payroll/unpay', { userId: row.id, month: data!.month }),
    onSuccess: () => {
      setUnpayFor(null);
      refresh();
    },
  });
  const payEveryone = useMutation({
    mutationFn: () => api.post<{ paid: number }>('/admin/payroll/pay-all', { month: data!.month }),
    onSuccess: () => {
      setPayAll(false);
      refresh();
    },
  });

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const counts = {
    due: rows.filter((r) => r.status === 'DUE').length,
    paid: rows.filter((r) => r.status === 'PAID').length,
    all: rows.length,
  };
  const shownRows = rows.filter((r) => (filter === 'all' ? true : filter === 'paid' ? r.status === 'PAID' : r.status === 'DUE'));

  if (query.isLoading) return <Loading />;
  if (query.isError) return <ErrorNote error={query.error} />;
  const shown = data!.month;
  const totals = data!.totals;
  const paidShare = totals.due > 0 ? Math.round((totals.paid / totals.due) * 100) : 0;

  /// The month as a spreadsheet — Excel opens Hebrew right with the BOM.
  const exportCsv = () => {
    const header = ['מאמן', 'טלפון', 'קבוצות', 'שעות', 'סוג תעריף', 'תעריף', 'לתשלום', 'סטטוס', 'שולם בתאריך', 'אמצעי', 'הערה'];
    const lines = rows.map((r) => [
      r.fullName,
      toLocalPhone(r.phone),
      r.teams.map((tm) => tm.nameHe).join(' / '),
      r.monthHours,
      r.payType ? t(`payroll.type.${r.payType}`) : '',
      r.rate ?? '',
      r.amount,
      r.status === 'PAID' ? t('payroll.paidShort') : t('payroll.waiting'),
      r.paidAt ? date(r.paidAt) : '',
      r.method ? t(`payments.methods.${r.method}`) : '',
      r.notes ?? '',
    ]);
    const csv = [header, ...lines].map((line) => line.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `שכר-מאמנים-${shown}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="stack">
      {/* Title, month, and the two actions that act on the whole month. */}
      <div className="fin-head">
        <div>
          <h2 style={{ margin: 0 }}>💼 {t('payroll.title')}</h2>
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            {t('payroll.subtitle')}
          </p>
        </div>
        <div className="fin-actions">
          <div className="month-switch" role="group" aria-label={t('payroll.month')}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMonth(shiftMonth(shown, -1))} aria-label={t('payroll.prevMonth')}>
              →
            </button>
            <span className="strong">{monthLabel(shown)}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMonth(shiftMonth(shown, 1))} aria-label={t('payroll.nextMonth')}>
              ←
            </button>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={rows.length === 0}>
            ⬇ {t('payroll.exportCsv')}
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setPayAll(true)} disabled={totals.remaining <= 0}>
            ✓ {t('payroll.payAllDue')}
          </button>
        </div>
      </div>

      {/* Four headline figures. */}
      <div className="fin-stats">
        <FinStat icon="💰" label={t('payroll.due')} value={money(totals.due)} hint={t('payroll.coachesN', { count: totals.coaches })} />
        <FinStat icon="✅" label={t('payroll.paid')} value={money(totals.paid)} hint={t('payroll.paidCount', { count: counts.paid })} tone="green" />
        <FinStat icon="⏳" label={t('payroll.remaining')} value={money(totals.remaining)} hint={t('payroll.dueCount', { count: counts.due })} tone={totals.remaining > 0 ? 'warn' : 'green'} />
        <FinStat
          icon="⚙️"
          label={t('payroll.missingRateTitle')}
          value={String(totals.missingRate)}
          hint={totals.missingRate > 0 ? t('payroll.missingRateShort') : t('payroll.allRatesSet')}
          tone={totals.missingRate > 0 ? 'warn' : undefined}
        />
      </div>

      {/* Salaries by month, beside how much of this month is paid. */}
      <div className="fin-charts">
        <MonthlyBars
          title={t('payroll.byMonth')}
          hint={t('payroll.byMonthHint')}
          aside={<>{t('admin.club.total')}: <span className="strong">{money(data!.history.reduce((sum, h) => sum + h.paid, 0))}</span></>}
          current={shown}
          items={data!.history.map((h) => {
            const [y, m] = h.month.split('-').map(Number);
            return { key: h.month, label: `${MONTHS_HE[m - 1].slice(0, 3)}${m === 1 ? ` ${String(y).slice(2)}` : ''}`, value: h.paid, title: `${monthLabel(h.month)}: ${money(h.paid)}` };
          })}
        />
        <DonutCard
          title={t('payroll.thisMonth')}
          hint={monthLabel(shown)}
          share={paidShare}
          first={{ label: t('payroll.paid'), value: money(totals.paid) }}
          second={{ label: t('payroll.remaining'), value: money(totals.remaining) }}
        />
      </div>

      {/* One row per coach. */}
      <div className="card">
        <div className="fin-table-head">
          <div>
            <div className="card-title">{t('payroll.payouts')}</div>
            <p className="small muted" style={{ margin: '2px 0 0' }}>
              {t('payroll.payoutsHint')}
            </p>
          </div>
          <div className="segmented" role="radiogroup" aria-label={t('payroll.filter')}>
            {(['due', 'paid', 'all'] as Filter[]).map((key) => (
              <button key={key} type="button" role="radio" aria-checked={filter === key} className={`segment${filter === key ? ' active' : ''}`} onClick={() => setFilter(key)}>
                {t(`payroll.filters.${key}`)} <span className="chip-count">{counts[key]}</span>
              </button>
            ))}
          </div>
        </div>

        {rows.length === 0 ? (
          <Empty icon="🧑‍🏫" title={t('payroll.noCoaches')} />
        ) : shownRows.length === 0 ? (
          <Empty icon="✅" title={filter === 'due' ? t('payroll.allPaid') : t('common.noResults')} />
        ) : (
          <div className="table-wrap table-fit-wrap">
            <table className="table table-fit fin-table">
              <thead>
                <tr>
                  <th>{t('admin.club.coach')}</th>
                  <th>{t('payroll.hours')}</th>
                  <th>{t('payroll.rate')}</th>
                  <th>{t('payroll.toPay')}</th>
                  <th>{t('common.status')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shownRows.map((row) => {
                  const paid = row.status === 'PAID';
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="fin-person">
                          <span className="fin-avatar" aria-hidden>
                            {initials(row.fullName)}
                          </span>
                          <div>
                            <div className="strong">
                              {row.fullName} <span className="small">{row.sportIds.map((id) => sports.find((s) => s.id === id)?.icon).join(' ')}</span>
                            </div>
                            <div className="small muted">
                              {row.teams.length ? row.teams.map((tm) => pick(tm, 'name')).join(' · ') : t('payroll.noTeams')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="strong num">{row.monthHours}</div>
                        <div className="small muted num">{t('payroll.perWeek', { hours: row.weeklyHours })}</div>
                      </td>
                      <td>
                        {row.rate === null ? (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => setRateFor(row)}>
                            {t('payroll.setRate')}
                          </button>
                        ) : (
                          <span className="pencil-line">
                            <span className="num">
                              {money(row.rate)} <span className="small muted">{row.payType === 'HOURLY' ? t('payroll.perHour') : t('payroll.perMonth')}</span>
                            </span>
                            <button type="button" className="pencil" onClick={() => setRateFor(row)} title={t('payroll.editRate')} aria-label={t('payroll.editRate')}>
                              ✏️
                            </button>
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="pencil-line">
                          <span className="strong num">{money(row.amount)}</span>
                          <button
                            type="button"
                            className="pencil"
                            onClick={() => (paid ? setPayFor(row) : setAmountFor(row))}
                            title={t('payroll.editAmount')}
                            aria-label={t('payroll.editAmount')}
                          >
                            ✏️
                          </button>
                        </span>
                        {row.overridden ? <div className="small muted">{t('payroll.overridden', { amount: money(row.suggested) })}</div> : null}
                      </td>
                      <td>
                        {paid ? (
                          <>
                            <Badge tone="green">✓ {t('payroll.paidShort')}</Badge>
                            <div className="small muted num" style={{ marginTop: 3 }}>
                              {row.paidAt ? date(row.paidAt) : ''}
                              {row.method ? ` · ${t(`payments.methods.${row.method}`)}` : ''}
                            </div>
                          </>
                        ) : row.rate === null && row.amount === 0 ? (
                          <Badge>{t('payroll.noRate')}</Badge>
                        ) : (
                          <Badge tone="warning">⏳ {t('payroll.waiting')}</Badge>
                        )}
                      </td>
                      <td style={{ textAlign: 'end' }}>
                        {paid ? (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setUnpayFor(row)}>
                            {t('payroll.unpay')}
                          </button>
                        ) : (
                          <button type="button" className="btn btn-green btn-sm" onClick={() => setPayFor(row)} disabled={row.rate === null && row.amount === 0}>
                            ✓ {t('payroll.markAsPaid')}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {totals.missingRate > 0 ? <Alert kind="warning">{t('payroll.missingRate', { count: totals.missingRate })}</Alert> : null}

      {rateFor ? <RateModal row={rateFor} onClose={() => setRateFor(null)} onSaved={refresh} /> : null}
      {payFor ? <PayModal row={payFor} month={shown} onClose={() => setPayFor(null)} onSaved={refresh} /> : null}
      {amountFor ? <AmountModal row={amountFor} month={shown} onClose={() => setAmountFor(null)} onSaved={refresh} /> : null}
      {unpayFor ? (
        <ConfirmDialog
          title={t('payroll.unpayTitle')}
          message={t('payroll.unpayConfirm', { name: unpayFor.fullName, amount: money(unpayFor.amount), month: monthLabel(shown) })}
          confirmLabel={t('payroll.unpayButton')}
          cancelLabel={t('common.cancel')}
          danger
          busy={unpay.isPending}
          onConfirm={() => unpay.mutate(unpayFor)}
          onCancel={() => setUnpayFor(null)}
        />
      ) : null}
      {payAll ? (
        <ConfirmDialog
          title={t('payroll.payAllTitle')}
          message={t('payroll.payAllConfirm', { amount: money(totals.remaining), month: monthLabel(shown) })}
          confirmLabel={t('payroll.payAllButton')}
          cancelLabel={t('common.cancel')}
          busy={payEveryone.isPending}
          onConfirm={() => payEveryone.mutate()}
          onCancel={() => setPayAll(false)}
        />
      ) : null}
    </div>
  );
}

/// One headline figure, with its icon.
function FinStat({ icon, label, value, hint, tone }: { icon: string; label: string; value: string; hint?: string; tone?: 'green' | 'warn' }) {
  return (
    <div className={`card fin-stat${tone ? ` is-${tone}` : ''}`}>
      <span className="fin-stat-icon" aria-hidden>
        {icon}
      </span>
      <div className="fin-stat-value num">{value}</div>
      <div className="small strong">{label}</div>
      {hint ? <div className="small muted">{hint}</div> : null}
    </div>
  );
}

function RateModal({ row, onClose, onSaved }: { row: PayrollRow; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { money } = useLocalized();
  const [payType, setPayType] = useState<CoachPayType>(row.payType ?? 'HOURLY');
  const [rate, setRate] = useState(row.rate != null ? String(row.rate) : '');
  const [notes, setNotes] = useState(row.rateNotes ?? '');
  const value = Number(rate) || 0;
  const preview = payType === 'MONTHLY' ? value : Math.round(value * row.monthHours * 100) / 100;

  const save = useMutation({
    mutationFn: () => api.put(`/admin/payroll/rate/${row.id}`, { payType, rate: value, notes: notes.trim() || null }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <Modal
      title={t('payroll.rateTitle', { name: row.fullName })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!rate || save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </button>
        </>
      }
    >
      {save.isError ? <ErrorNote error={save.error} /> : null}
      <div className="choice-row" role="radiogroup" aria-label={t('payroll.payType')}>
        {(['HOURLY', 'MONTHLY'] as CoachPayType[]).map((type) => (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={payType === type}
            className={`choice${payType === type ? ' active' : ''}`}
            onClick={() => setPayType(type)}
          >
            <span className="strong">{t(`payroll.type.${type}`)}</span>
            <span className="small muted">{t(`payroll.typeHint.${type}`)}</span>
          </button>
        ))}
      </div>

      <Field label={payType === 'HOURLY' ? t('payroll.ratePerHour') : t('payroll.ratePerMonth')}>
        <input className="input num" type="number" inputMode="decimal" min={0} value={rate} onChange={(e) => setRate(e.target.value)} autoFocus />
      </Field>
      <Field label={t('payroll.notes')}>
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {value > 0 ? (
        <Alert kind="info">
          {payType === 'HOURLY'
            ? t('payroll.previewHourly', { hours: row.monthHours, rate: money(value), amount: money(preview) })
            : t('payroll.previewMonthly', { amount: money(preview) })}
        </Alert>
      ) : null}
    </Modal>
  );
}

function PayModal({ row, month, onClose, onSaved }: { row: PayrollRow; month: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { money } = useLocalized();
  const editing = row.status === 'PAID';
  const [amount, setAmount] = useState(String(row.amount));
  const [hours, setHours] = useState(String(row.monthHours));
  const [method, setMethod] = useState<(typeof METHODS)[number]>((row.method as (typeof METHODS)[number]) ?? 'BANK_TRANSFER');
  const [notes, setNotes] = useState(row.notes ?? '');
  const [confirming, setConfirming] = useState(false);

  const save = useMutation({
    mutationFn: () =>
      api.post('/admin/payroll/pay', { userId: row.id, month, amount: Number(amount) || 0, hours: Number(hours) || null, method, notes: notes.trim() || null }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <>
    <Modal
      title={t(editing ? 'payroll.editTitle' : 'payroll.payTitle', { name: row.fullName, month: monthLabel(month) })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-green" disabled={save.isPending || !(Number(amount) >= 0)} onClick={() => setConfirming(true)}>
            ✓ {editing ? t('payroll.saveChanges') : t('payroll.confirmPaid')}
          </button>
        </>
      }
    >
      {save.isError ? <ErrorNote error={save.error} /> : null}
      <p className="small muted" style={{ marginTop: 0 }}>
        {t('payroll.payHint')}
      </p>
      <div className="grid grid-2">
        <Field label={t('payroll.amount')}>
          <input className="input num" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        <Field label={t('payroll.hours')}>
          <input className="input num" type="number" inputMode="decimal" min={0} value={hours} onChange={(e) => setHours(e.target.value)} />
        </Field>
      </div>
      <Field label={t('payroll.method')}>
        <select className="select" value={method} onChange={(e) => setMethod(e.target.value as (typeof METHODS)[number])}>
          {METHODS.map((m) => (
            <option key={m} value={m}>
              {t(`payments.methods.${m}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('payroll.notes')}>
        <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('payroll.notesPlaceholder')} />
      </Field>
    </Modal>
    {confirming ? (
      <ConfirmDialog
        title={editing ? t('payroll.editConfirmTitle') : t('payroll.payConfirmTitle')}
        message={t(editing ? 'payroll.editConfirm' : 'payroll.payConfirm', {
          name: row.fullName,
          amount: money(Number(amount) || 0),
          month: monthLabel(month),
          method: t(`payments.methods.${method}`),
        })}
        confirmLabel={editing ? t('payroll.saveChanges') : t('payroll.confirmPaid')}
        cancelLabel={t('common.cancel')}
        busy={save.isPending}
        onConfirm={() => save.mutate()}
        onCancel={() => setConfirming(false)}
      />
    ) : null}
    </>
  );
}


/// Changing what a month comes to (a cancelled practice, a tournament), without marking it paid.
function AmountModal({ row, month, onClose, onSaved }: { row: PayrollRow; month: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { money } = useLocalized();
  const [amount, setAmount] = useState(String(row.amount));
  const [hours, setHours] = useState(String(row.monthHours));
  const [notes, setNotes] = useState(row.notes ?? '');
  const [confirming, setConfirming] = useState(false);
  const save = useMutation({
    mutationFn: () => api.post('/admin/payroll/amount', { userId: row.id, month, amount: Number(amount) || 0, hours: Number(hours) || null, notes: notes.trim() || null }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <>
      <Modal
        title={t('payroll.amountTitle', { name: row.fullName, month: monthLabel(month) })}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={!(Number(amount) >= 0) || save.isPending} onClick={() => setConfirming(true)}>
              {t('payroll.saveChanges')}
            </button>
          </>
        }
      >
        {save.isError ? <ErrorNote error={save.error} /> : null}
        <p className="small muted" style={{ marginTop: 0 }}>
          {t('payroll.amountHint', { amount: money(row.suggested) })}
        </p>
        <div className="grid grid-2">
          <Field label={t('payroll.amount')}>
            <input className="input num" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </Field>
          <Field label={t('payroll.hours')}>
            <input className="input num" type="number" inputMode="decimal" min={0} value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
        </div>
        <Field label={t('payroll.notes')}>
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('payroll.notesPlaceholder')} />
        </Field>
      </Modal>
      {confirming ? (
        <ConfirmDialog
          title={t('payroll.editConfirmTitle')}
          message={t('payroll.amountConfirm', { name: row.fullName, month: monthLabel(month), amount: money(Number(amount) || 0) })}
          confirmLabel={t('payroll.saveChanges')}
          cancelLabel={t('common.cancel')}
          busy={save.isPending}
          onConfirm={() => save.mutate()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
    </>
  );
}
