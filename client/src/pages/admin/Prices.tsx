import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { PricePlan, Season } from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { Alert, Badge, Empty, ErrorNote, Field, Loading, Modal } from '../../components/ui';

interface PlanForm {
  nameAr: string;
  nameHe: string;
  annualAmount: number;
  allowInstallments: boolean;
  installmentCount: number;
  installmentIntervalMonths: number;
  installmentSurcharge: number;
  siblingDiscountPercent: number;
  siblingDiscountAmount: number;
  registrationFee: number;
  isActive: boolean;
}

const EMPTY: PlanForm = {
  nameAr: '',
  nameHe: '',
  annualAmount: 1200,
  allowInstallments: true,
  installmentCount: 4,
  installmentIntervalMonths: 3,
  installmentSurcharge: 0,
  siblingDiscountPercent: 0,
  siblingDiscountAmount: 500,
  registrationFee: 0,
  isActive: true,
};

export function AdminPrices() {
  const { t } = useTranslation();
  const { pick, money } = useLocalized();
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState<PricePlan | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<PlanForm>(EMPTY);
  const [error, setError] = useState<unknown>(null);

  const seasons = useQuery({ queryKey: ['admin-seasons'], queryFn: () => api.get<Season[]>('/admin/seasons') });
  const plans = useQuery({ queryKey: ['admin-plans'], queryFn: () => api.get<PricePlan[]>('/admin/price-plans') });

  const activeSeason = seasons.data?.find((s) => s.isActive);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-plans'] });
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  };

  const save = useMutation({
    mutationFn: (payload: PlanForm & { id?: string }) => {
      const body = {
        seasonId: activeSeason?.id,
        nameAr: payload.nameHe,
        nameHe: payload.nameHe,
        annualAmount: Number(payload.annualAmount),
        allowInstallments: payload.allowInstallments,
        installmentCount: Number(payload.installmentCount),
        installmentIntervalMonths: Number(payload.installmentIntervalMonths),
        installmentSurcharge: Number(payload.installmentSurcharge),
        siblingDiscountPercent: Number(payload.siblingDiscountPercent),
        siblingDiscountAmount: Number(payload.siblingDiscountAmount),
        registrationFee: Number(payload.registrationFee),
        isActive: payload.isActive,
      };

      return payload.id
        ? api.patch<PricePlan>(`/admin/price-plans/${payload.id}`, body)
        : api.post<PricePlan>('/admin/price-plans', body);
    },
    onSuccess: () => {
      invalidate();
      close();
    },
    onError: (err) => setError(err),
  });

  const remove = useMutation({
    meta: { successMessage: t('common.deleted') },
    mutationFn: (id: string) => api.delete(`/admin/price-plans/${id}`),
    onSuccess: invalidate,
    onError: (err) => setError(err),
  });

  const close = () => {
    setEditing(null);
    setCreating(false);
    setError(null);
  };

  const openEdit = (plan: PricePlan) => {
    setForm({
      nameAr: plan.nameAr,
      nameHe: plan.nameHe,
      annualAmount: plan.annualAmount,
      allowInstallments: plan.allowInstallments,
      installmentCount: plan.installmentCount,
      installmentIntervalMonths: plan.installmentIntervalMonths,
      installmentSurcharge: plan.installmentSurcharge,
      siblingDiscountPercent: plan.siblingDiscountPercent,
      siblingDiscountAmount: plan.siblingDiscountAmount,
      registrationFee: plan.registrationFee,
      isActive: plan.isActive,
    });
    setEditing(plan);
    setCreating(false);
    setError(null);
  };

  if (plans.isLoading) return <Loading />;

  // The per-payment figure the parent will actually see.
  const perInstallment = (plan: PlanForm) =>
    plan.installmentCount > 0
      ? Math.round(((plan.annualAmount + plan.installmentSurcharge) / plan.installmentCount) * 100) / 100
      : 0;

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      <div className="row-between">
        <h2>{t('admin.prices.title')}</h2>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!activeSeason}
          onClick={() => {
            setForm(EMPTY);
            setCreating(true);
            setError(null);
          }}
        >
          + {t('admin.prices.add')}
        </button>
      </div>

      <Alert kind="info">{t('admin.prices.editNotice')}</Alert>

      {plans.data && plans.data.length > 0 ? (
        <div className="grid grid-2">
          {plans.data.map((plan) => (
            <article key={plan.id} className="card">
              <div className="row-between">
                <h3>{pick(plan, 'name')}</h3>
                {!plan.isActive ? <Badge tone="danger">{t('common.inactive')}</Badge> : null}
              </div>

              <div style={{ fontSize: '1.8rem', fontWeight: 700, margin: '8px 0' }} className="num">
                {money(plan.annualAmount, plan.currency)}
              </div>

              <table className="table" style={{ minWidth: 0 }}>
                <tbody>
                  {plan.registrationFee > 0 ? (
                    <tr>
                      <td>{t('admin.prices.registrationFee')}</td>
                      <td className="num" style={{ textAlign: 'end' }}>
                        {money(plan.registrationFee)}
                      </td>
                    </tr>
                  ) : null}

                  <tr>
                    <td>{t('admin.prices.allowInstallments')}</td>
                    <td style={{ textAlign: 'end' }}>
                      {plan.allowInstallments ? (
                        <Badge tone="green">
                          {/* "4 × 3 כל כמה חודשים" was the two numbers glued to a
                              form-field label — a question used as a statement.
                              Spelt out instead. */}
                          {plan.installmentIntervalMonths === 1
                            ? t('admin.prices.installmentSummaryMonthly', { count: plan.installmentCount })
                            : t('admin.prices.installmentSummary', {
                                count: plan.installmentCount,
                                months: plan.installmentIntervalMonths,
                              })}
                        </Badge>
                      ) : (
                        <Badge>{t('common.no')}</Badge>
                      )}
                    </td>
                  </tr>

                  {plan.allowInstallments ? (
                    <tr>
                      <td>{t('enroll.installmentN', { n: 1 })}</td>
                      <td className="num strong" style={{ textAlign: 'end' }}>
                        ≈ {money(perInstallment(plan as unknown as PlanForm))}
                      </td>
                    </tr>
                  ) : null}

                  {plan.siblingDiscountAmount > 0 ? (
                    <tr>
                      <td>{t('admin.prices.siblingDiscountAmount')}</td>
                      <td className="num strong" style={{ textAlign: 'end', color: 'var(--accent-strong)' }}>
                        −{money(plan.siblingDiscountAmount)} → {money(plan.annualAmount - plan.siblingDiscountAmount)}
                      </td>
                    </tr>
                  ) : plan.siblingDiscountPercent > 0 ? (
                    <tr>
                      <td>{t('admin.prices.siblingDiscount')}</td>
                      <td className="num" style={{ textAlign: 'end' }}>
                        {plan.siblingDiscountPercent}%
                      </td>
                    </tr>
                  ) : null}

                  {plan._count ? (
                    <tr>
                      <td colSpan={2} className="small muted">
                        {t('admin.prices.usedBy', { count: plan._count.groups })}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>

              <div className="row" style={{ marginTop: 12 }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => openEdit(plan)}>
                  {t('common.edit')}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ color: 'var(--danger)' }}
                  onClick={() => {
                    if (window.confirm(t('common.confirmDelete'))) remove.mutate(plan.id);
                  }}
                >
                  {t('common.delete')}
                </button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="card">
          <Empty icon="💰" title={t('common.noResults')} />
        </div>
      )}

      {creating || editing ? (
        <Modal
          title={editing ? t('common.edit') : t('admin.prices.add')}
          onClose={close}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={close}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={save.isPending || !form.nameHe}
                onClick={() => save.mutate({ ...form, id: editing?.id })}
              >
                {save.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          <Field label={t('admin.groups.nameHe')}>
            <input className="input" value={form.nameHe} onChange={(e) => setForm({ ...form, nameHe: e.target.value })} />
          </Field>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.prices.annualAmount')}>
              <input
                className="input num"
                type="number"
                min={0}
                step={10}
                value={form.annualAmount}
                onChange={(e) => setForm({ ...form, annualAmount: Number(e.target.value) })}
              />
            </Field>

            <Field label={t('admin.prices.registrationFee')}>
              <input
                className="input num"
                type="number"
                min={0}
                value={form.registrationFee}
                onChange={(e) => setForm({ ...form, registrationFee: Number(e.target.value) })}
              />
            </Field>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.allowInstallments}
              onChange={(e) => setForm({ ...form, allowInstallments: e.target.checked })}
            />
            {t('admin.prices.allowInstallments')}
          </label>

          {form.allowInstallments ? (
            <>
              <div className="grid grid-3" style={{ gap: 0, columnGap: 14 }}>
                <Field label={t('admin.prices.installmentCount')}>
                  <input
                    className="input num"
                    type="number"
                    min={1}
                    max={12}
                    value={form.installmentCount}
                    onChange={(e) => setForm({ ...form, installmentCount: Number(e.target.value) })}
                  />
                </Field>

                <Field label={t('admin.prices.installmentInterval')}>
                  <input
                    className="input num"
                    type="number"
                    min={1}
                    max={12}
                    value={form.installmentIntervalMonths}
                    onChange={(e) => setForm({ ...form, installmentIntervalMonths: Number(e.target.value) })}
                  />
                </Field>

                <Field label={t('admin.prices.installmentSurcharge')}>
                  <input
                    className="input num"
                    type="number"
                    min={0}
                    value={form.installmentSurcharge}
                    onChange={(e) => setForm({ ...form, installmentSurcharge: Number(e.target.value) })}
                  />
                </Field>
              </div>

              <Alert kind="info">
                {form.installmentCount} × {money(perInstallment(form))} ={' '}
                {money(form.annualAmount + form.installmentSurcharge)}
              </Alert>
            </>
          ) : null}

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14, marginTop: 14 }}>
            <Field label={t('admin.prices.siblingDiscountAmount')} hint={t('admin.prices.siblingDiscountHint')}>
              <input
                className="input num"
                type="number"
                min={0}
                step={50}
                value={form.siblingDiscountAmount}
                onChange={(e) => setForm({ ...form, siblingDiscountAmount: Number(e.target.value) })}
              />
            </Field>

            <Field label={t('admin.prices.siblingDiscount')}>
              <input
                className="input num"
                type="number"
                min={0}
                max={100}
                disabled={form.siblingDiscountAmount > 0}
                value={form.siblingDiscountPercent}
                onChange={(e) => setForm({ ...form, siblingDiscountPercent: Number(e.target.value) })}
              />
            </Field>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.isActive}
              onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
            />
            {t('common.active')}
          </label>
        </Modal>
      ) : null}
    </div>
  );
}
