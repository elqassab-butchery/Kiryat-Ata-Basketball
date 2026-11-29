import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { Child, Installment, Payment, SiteSettings, Subscription } from '../api/types';
import { useLocalized, daysUntil } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { ChildSwitcher } from '../components/ChildSwitcher';
import { PaymentInstructions } from '../components/PaymentInstructions';
import { Badge, Empty, ErrorNote, Loading, ProgressBar, Stat } from '../components/ui';

interface PaymentSummary {
  total: number;
  paid: number;
  remaining: number;
  overdueCount: number;
  onlinePaymentsEnabled: boolean;
}

function installmentTone(status: Installment['status']) {
  switch (status) {
    case 'PAID':
      return 'green' as const;
    case 'OVERDUE':
      return 'danger' as const;
    case 'PARTIALLY_PAID':
      return 'warning' as const;
    case 'CANCELLED':
      return 'neutral' as const;
    default:
      return 'neutral' as const;
  }
}

export function PaymentsPage() {
  const { t } = useTranslation();
  const { pick, money, date, locale } = useLocalized();
  const queryClient = useQueryClient();

  const [childId, setChildId] = useState<string | null>(null);
  const [tab, setTab] = useState<'subscriptions' | 'upcoming' | 'history'>('subscriptions');
  const [error, setError] = useState<unknown>(null);

  const children = useQuery({ queryKey: ['children'], queryFn: () => api.get<Child[]>('/children') });

  const summary = useQuery({
    queryKey: ['payment-summary'],
    queryFn: () => api.get<PaymentSummary>('/payments/summary'),
  });

  const subscriptions = useQuery({
    queryKey: ['subscriptions', childId],
    queryFn: () => api.get<Subscription[]>('/subscriptions', { childId: childId ?? undefined }),
  });

  const installments = useQuery({
    queryKey: ['installments', childId],
    queryFn: () => api.get<Installment[]>('/payments/installments', { childId: childId ?? undefined, onlyOpen: true }),
  });

  const payments = useQuery({
    queryKey: ['payments', childId],
    queryFn: () => api.get<Payment[]>('/payments', { childId: childId ?? undefined }),
  });

  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.get<SiteSettings>('/catalog/settings') });

  /// The money recorded against one subscription, newest first.
  const paymentsFor = (subscriptionId: string): Payment[] =>
    (payments.data ?? []).filter((p) => p.subscriptionId === subscriptionId && p.status === 'COMPLETED');

  if (subscriptions.isLoading && !subscriptions.data) return <Loading />;

  const stats = summary.data;

  return (
    <Page title={t('payments.title')} subtitle={t('payments.subtitle')}>
      {error ? <ErrorNote error={error} /> : null}

      {children.data && children.data.length > 1 ? (
        <div style={{ marginBottom: 16 }}>
          <ChildSwitcher children={children.data} selectedId={childId} onSelect={setChildId} />
        </div>
      ) : null}

      {stats ? (
        <div className="grid grid-4" style={{ marginBottom: 20 }}>
          <Stat label={t('common.total')} value={money(stats.total)} />
          <Stat label={t('payments.paid')} value={money(stats.paid)} tone="green" />
          <Stat label={t('payments.remaining')} value={money(stats.remaining)} />
          <Stat
            label={t('dashboard.statOverdue')}
            value={stats.overdueCount}
            tone={stats.overdueCount > 0 ? 'danger' : 'green'}
          />
        </div>
      ) : null}

      {/* How to pay, in plain sight. This used to appear only inside the
          "pay now" modal, so a parent wanting the club's bank details had to
          open a payment they were not making to find them. */}
      <PaymentInstructions className="card" />

      <div className="tabs">
        <button type="button" className={`tab${tab === 'subscriptions' ? ' active' : ''}`} onClick={() => setTab('subscriptions')}>
          {t('payments.subscriptions')}
        </button>
        <button type="button" className={`tab${tab === 'upcoming' ? ' active' : ''}`} onClick={() => setTab('upcoming')}>
          {t('payments.upcoming')}
        </button>
        <button type="button" className={`tab${tab === 'history' ? ' active' : ''}`} onClick={() => setTab('history')}>
          {t('payments.history')}
        </button>
      </div>

      {tab === 'subscriptions' ? (
        subscriptions.data && subscriptions.data.length > 0 ? (
          <div className="stack">
            {subscriptions.data.map((subscription) => {
              const balance = subscription.balance;
              const cancelled = subscription.status === 'CANCELLED';

              return (
                <article key={subscription.id} className="card" style={{ opacity: cancelled ? 0.6 : 1 }}>
                  <div className="row-between" style={{ marginBottom: 12 }}>
                    <div>
                      <div className="row" style={{ gap: 8 }}>
                        <span
                          className="dot"
                          style={{ background: subscription.enrollment?.group?.color ?? 'var(--brand)' }}
                        />
                        <h3>
                          {subscription.child?.firstName} {subscription.child?.lastName}
                        </h3>
                        <Badge tone={subscription.status === 'ACTIVE' ? 'green' : cancelled ? 'danger' : 'orange'}>
                          {t(`payments.subscriptionStatus.${subscription.status}`)}
                        </Badge>
                      </div>
                      <div className="small muted" style={{ marginTop: 2 }}>
                        {pick(subscription.enrollment?.group, 'name')} ·{' '}
                        {subscription.plan === 'FULL' ? t('enroll.planFull') : t('enroll.planInstallments')}
                      </div>
                    </div>

                    <div style={{ textAlign: 'end' }}>
                      <div className="num strong" style={{ fontSize: '1.2rem' }}>
                        {money(subscription.totalAmount, subscription.currency)}
                      </div>
                      {balance ? (
                        <div className="small muted">
                          {t('payments.remaining')}: <span className="num">{money(balance.remaining)}</span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {balance ? <ProgressBar value={balance.paid} max={balance.total} /> : null}

                  {/*
                    What this family has actually paid, not the schedule it
                    was divided into. A parent checking their account wants
                    to see the money they handed over and the receipt it came
                    with; the dates still to come are their own tab.
                  */}
                  <div className="stack" style={{ gap: 8, marginTop: 14 }}>
                    {paymentsFor(subscription.id).length === 0 ? (
                      <p className="muted small" style={{ margin: 0 }}>
                        {t('payments.nonePaidYet')}
                      </p>
                    ) : (
                      paymentsFor(subscription.id).map((payment) => (
                        <div key={payment.id} className="installment paid">
                          <span className="installment-seq">✓</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="strong small">{date(payment.paidAt)}</div>
                            <div className="small muted">
                              {t(`payments.methods.${payment.method}`)}
                              {payment.receiptNumber ? ` · ${t('payments.receipt')} ${payment.receiptNumber}` : ''}
                            </div>
                          </div>
                          <div style={{ textAlign: 'end' }}>
                            <div className="num strong">{money(payment.amount, payment.currency)}</div>
                          </div>
                          <Link to={`/app/receipt/${payment.id}`} className="btn btn-ghost btn-sm">
                            {t('payments.viewReceipt')}
                          </Link>
                        </div>
                      ))
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="card">
            <Empty icon="💳" title={t('payments.noSubscriptions')} />
          </div>
        )
      ) : null}

      {tab === 'upcoming' ? (
        installments.data && installments.data.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('nav.children')}</th>
                  <th>{t('admin.changes.group')}</th>
                  <th>{t('payments.dueDate')}</th>
                  <th>{t('payments.amount')}</th>
                  <th>{t('common.status')}</th>
                </tr>
              </thead>
              <tbody>
                {installments.data.map((installment) => (
                  <tr key={installment.id}>
                    <td>
                      {installment.subscription?.child?.firstName} {installment.subscription?.child?.lastName}
                    </td>
                    <td className="muted">{pick(installment.subscription?.enrollment?.group, 'name')}</td>
                    <td className="num">{date(installment.dueDate)}</td>
                    <td className="num strong">{money(installment.amount)}</td>
                    <td>
                      <Badge tone={installmentTone(installment.status)}>
                        {t(`payments.installmentStatus.${installment.status}`)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card">
            <Empty icon="✅" title={t('payments.noPayments')} />
          </div>
        )
      ) : null}

      {tab === 'history' ? (
        payments.data && payments.data.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('payments.paidAt')}</th>
                  <th>{t('nav.children')}</th>
                  <th>{t('payments.amount')}</th>
                  <th>{t('payments.method')}</th>
                  <th>{t('payments.receipt')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {payments.data.map((payment) => (
                  <tr key={payment.id}>
                    <td className="num">{date(payment.paidAt)}</td>
                    <td>
                      {payment.subscription?.child?.firstName} {payment.subscription?.child?.lastName}
                    </td>
                    <td className="num strong">{money(payment.amount, payment.currency)}</td>
                    <td>{t(`payments.methods.${payment.method}`)}</td>
                    <td className="num strong">
                      <Link to={`/app/receipt/${payment.id}`}>{payment.receiptNumber ?? '—'}</Link>
                    </td>
                    {/* The same receipt the WhatsApp notice links to. Without
                        this the page is reachable only from that one message,
                        which is no use to a parent looking back at an older
                        payment. */}
                    <td>
                      <Link to={`/app/receipt/${payment.id}`} className="btn btn-ghost btn-sm">
                        {t('payments.viewReceipt')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card">
            <Empty icon="🧾" title={t('payments.noPayments')} />
          </div>
        )
      ) : null}

    </Page>
  );
}
