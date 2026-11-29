import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { matchesName } from '../../lib/nameSearch';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../../api/client';
import type {
  AdminSubscriptionsResponse,
  Paged,
  Payment,
  PaymentMethod,
  PricePlan,
  Subscription,
  User,
} from '../../api/types';
import { useLocalized } from '../../hooks/useLocalized';
import { useToast } from '../../context/ToastContext';
import { SendReceiptButton } from '../../components/SendReceiptButton';
import { MONTHS_HE } from './Overview';

/// The first month the ledger is broken down by — the start of the club's
/// first season on the app. Earlier payments still count in the totals.
const FIRST_MONTH = '2026-08';

/// "yyyy-MM" of a payment's date, in the viewer's own time zone.
function monthOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/// Every month from FIRST_MONTH up to the current one, newest first.
function monthsSinceStart(): string[] {
  const now = new Date();
  const out: string[] = [];
  let [y, m] = FIRST_MONTH.split('-').map(Number);
  while (y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth() + 1)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out.reverse();
}
import { Alert, Badge, Empty, ErrorNote, Field, Loading, Modal, PencilIcon, Stat, TrashIcon, toLocalPhone } from '../../components/ui';

/// Every method a payment can be recorded under, in the order the club uses
/// them. MASLAKA is omitted: it is set by the gateway, never typed by hand.
const METHODS: PaymentMethod[] = ['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER', 'OTHER'];

/// How much of the fee has arrived — the axis both tabs are filtered on.
type PaidFilter = 'ALL' | 'PAID' | 'PARTIAL' | 'NONE';

const PAID_FILTERS: PaidFilter[] = ['ALL', 'PAID', 'PARTIAL', 'NONE'];

/// Which bucket a family falls into, from the money alone.
function paidStateOf(total: number, paid: number): Exclude<PaidFilter, 'ALL'> {
  if (total - paid <= 0.01) return 'PAID';
  return paid > 0.01 ? 'PARTIAL' : 'NONE';
}

/// yyyy-MM-dd for a date input, from an ISO timestamp.
function dateInput(value: string | null | undefined): string {
  if (!value) return new Date().toISOString().slice(0, 10);
  return new Date(value).toISOString().slice(0, 10);
}

export function AdminFinance() {
  const { t } = useTranslation();
  const { pick, money, date } = useLocalized();
  const monthNames = MONTHS_HE;
  const monthLabel = (key: string) => `${monthNames[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;
  const queryClient = useQueryClient();
  const toast = useToast();

  /// Every write ends in a toast, so an action that quietly did nothing is
  /// impossible to mistake for one that worked.
  const failed = (err: unknown) => {
    setError(err);
    const code = err instanceof ApiError ? err.code : 'generic';
    toast.failure(t(`errors.${code}`, { defaultValue: t('common.saveFailed') }));
  };

  const [params] = useSearchParams();
  const [view, setView] = useState<'subscriptions' | 'payments'>(
    params.get('view') === 'payments' ? 'payments' : 'subscriptions'
  );
  const [paidFilter, setPaidFilter] = useState<PaidFilter>('ALL');
  /*
   * The slice of the ledger being looked at: a date range and a method,
   * both answered by the server.
   *
   * Server-side rather than filtered in the browser, because the question is
   * "how much came in" and the browser only ever holds one page of receipts.
   * Adding up what it happens to have would quietly understate the answer as
   * soon as the club passes a few hundred payments.
   */
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<unknown>(null);

  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [editingSubscription, setEditingSubscription] = useState<Subscription | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualParentId, setManualParentId] = useState('');
  const [manualChildId, setManualChildId] = useState('');
  const [payForm, setPayForm] = useState({
    amount: 0,
    method: 'CASH' as PaymentMethod,
    paidAt: new Date().toISOString().slice(0, 10),
    notes: '',
    notify: true,
  });

  // Each edit dialog keeps its own draft so an open form is never rewritten by
  // a background refetch landing underneath it.
  const [paymentEdit, setPaymentEdit] = useState({
    amount: 0,
    method: 'CASH' as PaymentMethod,
    paidAt: '',
    notes: '',
  });
  /// `extraDiscount` is the admin's own discount; the sibling discount is
  /// added to it automatically and shown, not typed.
  const [subscriptionEdit, setSubscriptionEdit] = useState({
    baseAmount: 0,
    siblingDiscount: 0,
    extraDiscount: 0,
    pricePlanId: '',
  });

  // Filtering is client-side: the whole roster is a couple of hundred rows and
  // already loaded, so a round trip per filter change would only add latency.
  const subscriptions = useQuery({
    queryKey: ['admin-subscriptions'],
    queryFn: () => api.get<AdminSubscriptionsResponse>('/admin/subscriptions', { pageSize: 200 }),
  });

  // Feeds the price-plan selector when re-pricing a subscription.
  const pricePlans = useQuery({
    queryKey: ['admin-price-plans'],
    queryFn: () => api.get<PricePlan[]>('/admin/price-plans'),
  });

  // Drives the manual entry picker: parent -> child -> subscription.
  const parents = useQuery({
    queryKey: ['admin-parents', ''],
    queryFn: () => api.get<Paged<User>>('/admin/parents', { pageSize: 200 }),
  });

  const payments = useQuery({
    queryKey: ['admin-payments', from, to, method],
    queryFn: () =>
      api.get<Paged<Payment> & { byMonth?: { month: string; amount: number; count: number }[] }>('/admin/payments', {
        pageSize: 200,
        from: from || undefined,
        to: to || undefined,
        method: method || undefined,
      }),
    enabled: view === 'payments',
  });

  /// Picking a month is the same question with the range filled in for you.
  const pickMonth = (key: string | null) => {
    if (!key) {
      setFrom('');
      setTo('');
      return;
    }
    const [year, m] = key.split('-').map(Number);
    setFrom(`${key}-01`);
    // Day 0 of the next month is the last day of this one, leap years and all.
    setTo(new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10));
  };

  /// Which month chip, if any, the current range is exactly.
  const month = from && to && from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') ? from.slice(0, 7) : null;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-subscriptions'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-payments'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-stats'] });
  };

  const savePayment = useMutation({
    mutationFn: () =>
      api.patch(`/admin/payments/${editingPayment!.id}`, {
        amount: Number(paymentEdit.amount),
        method: paymentEdit.method,
        paidAt: paymentEdit.paidAt,
        notes: paymentEdit.notes || null,
      }),
    onSuccess: () => {
      invalidate();
      setEditingPayment(null);
    },
    onError: failed,
  });

  /**
   * Saves the one dialog: the subscription first, then any payment entered
   * alongside it.
   *
   * Order matters. Editing the price changes what is owed, and the server caps
   * a payment at the outstanding balance — so the new figures have to land
   * before the money is measured against them.
   */
  const saveSubscription = useMutation({
    mutationFn: async () => {
      // Only the discount is editable here now. Everything else the server is
      // not told about keeps its current value, and the status follows the
      // money rather than being set by hand.
      await api.patch(`/admin/subscriptions/${editingSubscription!.id}`, {
        extraDiscount: Number(subscriptionEdit.extraDiscount),
      });

      // The payment half is optional: leaving the amount at zero means the
      // admin only came to adjust the subscription.
      const amount = Number(payForm.amount);
      if (amount > 0) {
        await api.post('/admin/payments', {
          subscriptionId: editingSubscription!.id,
          amount,
          method: payForm.method,
          paidAt: payForm.paidAt,
          notes: payForm.notes || undefined,
          notify: payForm.notify,
        });
      }
    },
    onSuccess: () => {
      invalidate();
      setEditingSubscription(null);
    },
    onError: failed,
  });

  const voidPayment = useMutation({
    meta: { successMessage: t('admin.finance.paymentVoided') },
    mutationFn: (id: string) => api.delete(`/admin/payments/${id}`),
    onSuccess: () => {
      invalidate();
    },
    onError: failed,
  });

  /*
   * Rows in payment order: settled families first, then part-paid, then those
   * who have paid nothing — and alphabetically inside each band.
   *
   * Children with no subscription at all sort last: they have paid nothing and
   * there is nothing to act on, so they belong below the families who at least
   * have a bill.
   */
  const needle = search.trim().toLowerCase();

  const subscriptionRows = useMemo(() => {
    const rows = subscriptions.data?.items ?? [];
    const rank = { PAID: 0, PARTIAL: 1, NONE: 2 } as const;

    return rows
      .filter((row) => {
        if (!matchesName(row.child?.firstName, row.child?.lastName, needle)) return false;
        if (paidFilter === 'ALL') return true;
        return paidStateOf(row.balance?.total ?? 0, row.balance?.paid ?? 0) === paidFilter;
      })
      .slice()
      .sort((a, b) => {
        const byState =
          rank[paidStateOf(a.balance?.total ?? 0, a.balance?.paid ?? 0)] -
          rank[paidStateOf(b.balance?.total ?? 0, b.balance?.paid ?? 0)];
        if (byState !== 0) return byState;
        return `${a.child?.firstName} ${a.child?.lastName}`.localeCompare(`${b.child?.firstName} ${b.child?.lastName}`);
      });
  }, [subscriptions.data, paidFilter, needle]);

  // Unbilled children have paid nothing, so they only belong under "all" and
  // "nothing paid".
  const unbilledRows = useMemo(() => {
    if (paidFilter === 'PAID' || paidFilter === 'PARTIAL') return [];
    const rows = subscriptions.data?.unbilled ?? [];
    if (!needle) return rows;
    return rows.filter((c) => matchesName(c.firstName, c.lastName, needle));
  }, [subscriptions.data, paidFilter, needle]);

  /// The ledger filters on the same axis: what the family owes overall.
  const paymentRows = useMemo(() => {
    const rows = payments.data?.items ?? [];
    // The date range and the method are the server's job; what is left here
    // is the name box and the owes-nothing/owes-something split.
    if (paidFilter === 'ALL' && !needle) return rows;

    return rows.filter((row) => {
      if (!matchesName(row.subscription?.child?.firstName, row.subscription?.child?.lastName, needle)) return false;
      if (paidFilter === 'ALL') return true;
      const remaining = row.subscriptionRemaining ?? 0;
      const state = remaining <= 0.01 ? 'PAID' : 'PARTIAL';
      // A recorded payment means something has been paid, so "nothing paid"
      // can never match a row here.
      return state === paidFilter;
    });
  }, [payments.data, paidFilter, needle]);

  /*
   * How much came in each month since the club started on the app.
   *
   * Counted by the server over the whole ledger, so a month still shows its
   * real total while the range below is narrowed to a single week — and so
   * the figures do not quietly shrink to whatever one page happened to hold.
   */
  const monthlyTotals = useMemo(() => {
    const counted = new Map((payments.data?.byMonth ?? []).map((row) => [row.month, row]));
    return monthsSinceStart().map((key) => ({
      key,
      amount: counted.get(key)?.amount ?? 0,
      count: counted.get(key)?.count ?? 0,
    }));
  }, [payments.data]);

  /// What was collected by each method — how much of it is cash, above all —
  /// over whatever the ledger is currently filtered to.
  const collectedByMethod = useMemo(() => {
    const totals = new Map<PaymentMethod, number>();
    for (const row of paymentRows) totals.set(row.method, (totals.get(row.method) ?? 0) + row.amount);
    return [...totals].sort((a, b) => b[1] - a[1]);
  }, [paymentRows]);

  /// The newest electronic receipt, whatever the filters: "which number did I
  /// hand out last?" is a question about the book, not about one family.
  const lastReceipt = useMemo(
    () =>
      (payments.data?.items ?? []).reduce<Payment | null>(
        (last, row) => (row.receiptSerial != null && (last?.receiptSerial ?? 0) < row.receiptSerial ? row : last),
        null
      ),
    [payments.data]
  );

  // Children of the chosen parent, and the subscription each one has.
  const manualChildren = parents.data?.items.find((x) => x.id === manualParentId)?.children ?? [];
  const manualSubscription = subscriptions.data?.items.find((x) => x.childId === manualChildId) ?? null;

  const openPaymentEdit = (payment: Payment) => {
    setPaymentEdit({
      amount: payment.amount,
      method: payment.method,
      paidAt: dateInput(payment.paidAt),
      notes: payment.notes ?? '',
    });
    setEditingPayment(payment);
    setError(null);
  };

  const openSubscriptionEdit = (subscription: Subscription) => {
    const sibling = subscription.siblingDiscount ?? 0;
    setSubscriptionEdit({
      baseAmount: subscription.baseAmount,
      siblingDiscount: sibling,
      extraDiscount: Math.max(0, Math.round((subscription.discountAmount - sibling) * 100) / 100),
      pricePlanId: subscription.pricePlanId,
    });

    /*
     * The payment amount starts empty, not at the next instalment.
     *
     * A suggested figure made sense when this was only a "record a payment"
     * dialog. Now that the same form also edits the subscription, a pre-filled
     * amount means every save quietly takes a payment as well — correcting a
     * price would hand the family a receipt nobody asked for. The admin types
     * what they actually received.
     */
    setPayForm({
      amount: 0,
      method: 'CASH',
      paidAt: new Date().toISOString().slice(0, 10),
        notes: '',
      notify: true,
    });

    setEditingSubscription(subscription);
    setError(null);
  };

  /*
   * What the dialog is working with right now, recomputed as the admin types
   * rather than read from the row — editing the price changes what is left to
   * pay, and the payment cap has to follow it.
   */
  const liveTotal = Math.max(
    0,
    Math.round(
      (Number(subscriptionEdit.baseAmount) - subscriptionEdit.siblingDiscount - Number(subscriptionEdit.extraDiscount)) * 100
    ) / 100
  );
  // baseAmount is no longer shown, but it still sets the total the discount
  // comes off, so it is kept in the form state.
  const livePaid = editingSubscription?.balance?.paid ?? 0;
  const liveRemaining = Math.max(0, Math.round((liveTotal - livePaid) * 100) / 100);
  const planLabel = (() => {
    const plan = pricePlans.data?.find((x) => x.id === editingSubscription?.pricePlanId);
    return plan ? `${pick(plan, 'name')} · ${money(plan.annualAmount)}` : '—';
  })();

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      <div className="row-between">
        <div className="tabs" style={{ border: 0, margin: 0 }}>
          <button
            type="button"
            className={`tab${view === 'subscriptions' ? ' active' : ''}`}
            onClick={() => setView('subscriptions')}
          >
            {t('admin.finance.subscriptions')}
          </button>
          <button type="button" className={`tab${view === 'payments' ? ' active' : ''}`} onClick={() => setView('payments')}>
            {t('admin.finance.payments')}
          </button>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setManualParentId('');
              setManualChildId('');
              setError(null);
              setManualOpen(true);
            }}
          >
            + {t('admin.finance.recordManual')}
          </button>
        </div>
      </div>

      {/* One filter for both tabs: they are two views of the same question.
          Its own class because `.child-chip` is also the header's account
          button, and the two were otherwise indistinguishable. */}
      <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <input
          className="input"
          style={{ maxWidth: 260 }}
          type="search"
          placeholder={t('admin.finance.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t('common.search')}
        />

        <div className="row paid-filter" role="group" style={{ gap: 6, flexWrap: 'wrap' }}>
        {PAID_FILTERS.map((option) => (
          <button
            key={option}
            type="button"
            className={`child-chip${paidFilter === option ? ' active' : ''}`}
            aria-pressed={paidFilter === option}
            onClick={() => setPaidFilter(option)}
          >
            {t(`admin.finance.filter.${option}`)}
            </button>
          ))}
        </div>
      </div>

      {view === 'subscriptions' ? (
        <>

          {subscriptions.isLoading ? (
            <Loading />
          ) : subscriptionRows.length > 0 || unbilledRows.length > 0 ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('nav.children')}</th>
                    <th>{t('admin.changes.group')}</th>
                    <th>{t('payments.paid')}</th>
                    <th>{t('payments.remaining')}</th>
                    <th>{t('admin.finance.paidState')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {subscriptionRows.map((subscription) => (
                    <tr key={subscription.id}>
                      <td className="strong">
                        {subscription.child?.firstName} {subscription.child?.lastName}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 6 }}>
                          <span
                            className="dot"
                            style={{ background: subscription.enrollment?.group?.color ?? 'var(--brand)' }}
                          />
                          {pick(subscription.enrollment?.group, 'name')}
                        </div>
                      </td>
                      <td className="num" style={{ color: 'var(--accent-strong)' }}>
                        {money(subscription.balance?.paid ?? 0)}
                      </td>
                      <td className="num strong">{money(subscription.balance?.remaining ?? 0)}</td>
                      <td>
                        {/* Judged on the balance, not on `status` — an admin can
                            set the status by hand, but the money is the money.
                            Three states, because "paid 1,000 of 3,500" is
                            neither paid nor untouched. */}
                        {(() => {
                          const state = paidStateOf(subscription.balance?.total ?? 0, subscription.balance?.paid ?? 0);
                          return (
                            <Badge tone={state === 'PAID' ? 'green' : state === 'PARTIAL' ? 'warning' : 'danger'}>
                              {t(`admin.finance.filter.${state}`)}
                            </Badge>
                          );
                        })()}
                      </td>
                      <td>
                        {/* One action: the dialog both adjusts the subscription
                            and takes a payment against it. */}
                        <button
                          type="button"
                          className="icon-btn"
                          title={t('admin.finance.manageSubscription')}
                          aria-label={t('admin.finance.manageSubscription')}
                          onClick={() => openSubscriptionEdit(subscription)}
                        >
                          <PencilIcon />
                        </button>
                      </td>
                    </tr>
                  ))}

                  {/* Children enrolled but never billed. They have no
                      subscription to act on, so the row states that plainly
                      rather than offering buttons that cannot work. */}
                  {unbilledRows.map((child) => (
                    <tr key={child.id} className="row-muted">
                      <td className="strong">
                        {child.firstName} {child.lastName}
                      </td>
                      <td>
                        {child.groups.map((group) => (
                          <div key={group.id} className="row" style={{ gap: 6 }}>
                            <span className="dot" style={{ background: group.color }} />
                            {pick(group, 'name')}
                          </div>
                        ))}
                      </td>
                      <td className="muted num">—</td>
                      <td className="muted num">—</td>
                      <td>
                        <div className="row" style={{ gap: 5 }}>
                          <Badge tone="danger">{t('admin.finance.filter.NONE')}</Badge>
                          <Badge tone="neutral">{t('admin.finance.noSubscriptionShort')}</Badge>
                        </div>
                      </td>
                      <td />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card">
              <Empty icon="💳" title={t('common.noResults')} />
            </div>
          )}
        </>
      ) : null}

      {view === 'payments' ? (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="card-head">
            <span className="card-title">{t('admin.finance.range')}</span>
          </div>

          {/* The question this answers: how much of which kind of money came
              in between two dates. Both ends are inclusive. */}
          <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <Field label={t('admin.finance.from')}>
              <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('admin.finance.to')}>
              <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Field label={t('payments.method')}>
              <select
                className="select"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod | '')}
              >
                <option value="">{t('admin.finance.allMethods')}</option>
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {t(`payments.methods.${m}`)}
                  </option>
                ))}
              </select>
            </Field>
            {from || to || method ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setFrom('');
                  setTo('');
                  setMethod('');
                }}
              >
                {t('common.clear')}
              </button>
            ) : null}
          </div>

          <hr className="sep" />

          <div className="card-head">
            <span className="card-title">{t('admin.finance.byMonth')}</span>
          </div>
          {/* Tapping a month narrows the whole ledger below to it. */}
          <div className="row" role="group" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`child-chip${month === null ? ' active' : ''}`}
              aria-pressed={month === null}
              onClick={() => pickMonth(null)}
            >
              {t('admin.finance.allMonths')}
            </button>
            {monthlyTotals.map((row) => (
              <button
                key={row.key}
                type="button"
                className={`child-chip${month === row.key ? ' active' : ''}`}
                aria-pressed={month === row.key}
                onClick={() => pickMonth(row.key)}
              >
                {monthLabel(row.key)} · <span className="num strong">{money(row.amount)}</span>
                <span className="muted small"> ({t('admin.finance.paymentsCount', { count: row.count })})</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {view === 'payments' ? (
        payments.isLoading ? (
          <Loading />
        ) : paymentRows.length > 0 ? (
          <>
            <div className="grid grid-3">
              <Stat
                icon="✅"
                label={t('admin.finance.collected')}
                value={money(payments.data?.totalAmount ?? 0)}
                hint={collectedByMethod.map(([method, amount]) => (
                  <div key={method}>
                    {t(`payments.methods.${method}`)}: <span className="num">{money(amount)}</span>
                  </div>
                ))}
                tone="green"
              />
              <Stat icon="🧾" label={t('admin.finance.payments')} value={payments.data?.total ?? paymentRows.length} />
              {lastReceipt ? (
                <Stat
                  icon="🔖"
                  label={t('admin.finance.lastReceipt')}
                  value={
                    <Link to={`/admin/receipt/${lastReceipt.id}`} target="_blank" className="num">
                      {lastReceipt.receiptNumber}
                    </Link>
                  }
                  hint={`${lastReceipt.subscription?.child?.firstName ?? ''} ${lastReceipt.subscription?.child?.lastName ?? ''} · ${date(lastReceipt.paidAt)}`}
                />
              ) : null}
            </div>

            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('payments.paidAt')}</th>
                    <th>{t('nav.children')}</th>
                    <th>{t('payments.amount')}</th>
                    <th>{t('payments.remaining')}</th>
                    <th>{t('payments.method')}</th>
                    <th>{t('payments.receipt')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {paymentRows.map((payment) => (
                    <tr key={payment.id}>
                      <td className="num">{date(payment.paidAt)}</td>
                      {/* Opens every receipt this child's family was given. */}
                      <td>
                        <Link
                          to={`/admin/family/${payment.subscription?.child?.parentId}?child=${payment.subscription?.childId}`}
                        >
                          {payment.subscription?.child?.firstName} {payment.subscription?.child?.lastName}
                        </Link>
                      </td>
                      <td className="num strong">{money(payment.amount, payment.currency)}</td>
                      <td className="num">
                        {payment.subscriptionRemaining === undefined ? (
                          '—'
                        ) : payment.subscriptionRemaining <= 0 ? (
                          <Badge tone="green">{t('admin.finance.paidFull')}</Badge>
                        ) : (
                          <span className="strong" style={{ color: 'var(--danger)' }}>
                            {money(payment.subscriptionRemaining, payment.currency)}
                          </span>
                        )}
                      </td>
                      <td>{t(`payments.methods.${payment.method}`)}</td>
                      {/* The club's copy of the receipt — the page the family
                          was sent — one tap from the ledger. */}
                      <td className="num">
                        <Link to={`/admin/receipt/${payment.id}`} target="_blank">
                          {payment.receiptNumber ?? t('payments.viewReceipt')}
                        </Link>
                      </td>
                      <td>
                        {payment.status === 'COMPLETED' ? (
                          <div className="row" style={{ gap: 4 }}>
                            <SendReceiptButton
                              payment={payment}
                              parentName={payment.subscription?.child?.parent?.fullName ?? ''}
                            />
                            <button
                              type="button"
                              className="icon-btn"
                              title={t('common.edit')}
                              aria-label={t('common.edit')}
                              onClick={() => openPaymentEdit(payment)}
                            >
                              <PencilIcon />
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              title={t('admin.finance.voidPayment')}
                              aria-label={t('admin.finance.voidPayment')}
                              onClick={() => {
                                if (window.confirm(t('admin.finance.voidConfirm'))) voidPayment.mutate(payment.id);
                              }}
                            >
                              <TrashIcon />
                            </button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="card">
            <Empty icon="🧾" title={t('payments.noPayments')} />
          </div>
        )
      ) : null}

      {manualOpen ? (
        <Modal
          title={t('admin.finance.recordManual')}
          onClose={() => setManualOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setManualOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!manualSubscription || manualSubscription.settled}
                onClick={() => {
                  if (!manualSubscription || manualSubscription.settled) return;
                  setManualOpen(false);
                  openSubscriptionEdit(manualSubscription);
                }}
              >
                {t('common.next')}
              </button>
            </>
          }
        >
          <Field label={t('admin.finance.selectParent')}>
            <select
              className="select"
              value={manualParentId}
              onChange={(e) => {
                setManualParentId(e.target.value);
                setManualChildId('');
              }}
            >
              <option value="">—</option>
              {parents.data?.items.map((parent) => (
                <option key={parent.id} value={parent.id}>
                  {parent.fullName} · {toLocalPhone(parent.phone)}
                </option>
              ))}
            </select>
          </Field>

          {manualParentId ? (
            <Field label={t('admin.finance.selectChild')}>
              <select className="select" value={manualChildId} onChange={(e) => setManualChildId(e.target.value)}>
                <option value="">—</option>
                {manualChildren.map((child) => (
                  <option key={child.id} value={child.id}>
                    {child.firstName} {child.lastName}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {/* A payment has to land on a subscription, so say so plainly when
              the child has not been enrolled yet. */}
          {manualChildId && !manualSubscription ? (
            <Alert kind="warning">{t('admin.finance.noSubscription')}</Alert>
          ) : null}

          {manualSubscription ? (
            <div className="card card-tight" style={{ marginTop: 6 }}>
              <div className="row-between">
                <span className="muted">{pick(manualSubscription.enrollment?.group, 'name')}</span>
                <span className="num strong">{money(manualSubscription.balance?.remaining ?? 0)}</span>
              </div>
              <div className="small muted">{t('payments.remaining')}</div>
            </div>
          ) : null}

          {/* Say why the button is dead rather than leaving it inexplicably
              greyed out. */}
          {manualSubscription?.settled ? (
            <Alert kind="success">{t('admin.finance.alreadySettled')}</Alert>
          ) : null}
        </Modal>
      ) : null}

      {/* --- correct a recorded payment ------------------------------------ */}
      {editingPayment ? (
        <Modal
          title={t('admin.finance.editPayment')}
          onClose={() => setEditingPayment(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditingPayment(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savePayment.isPending || Number(paymentEdit.amount) <= 0}
                onClick={() => savePayment.mutate()}
              >
                {savePayment.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          <Alert kind="info">{t('admin.finance.editPaymentNote')}</Alert>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            <Field label={t('admin.finance.amount')}>
              <input
                className="input num"
                type="number"
                min={0}
                step={0.01}
                value={paymentEdit.amount}
                onChange={(e) => setPaymentEdit({ ...paymentEdit, amount: Number(e.target.value) })}
              />
            </Field>

            <Field label={t('admin.finance.method')}>
              <select
                className="select"
                value={paymentEdit.method}
                onChange={(e) => setPaymentEdit({ ...paymentEdit, method: e.target.value as PaymentMethod })}
              >
                {METHODS.map((method) => (
                  <option key={method} value={method}>
                    {t(`payments.methods.${method}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field label={t('admin.finance.paidAt')}>
            <input
              className="input num"
              type="date"
              value={paymentEdit.paidAt}
              onChange={(e) => setPaymentEdit({ ...paymentEdit, paidAt: e.target.value })}
            />
          </Field>

          <Field label={`${t('common.notes')} (${t('common.optional')})`}>
            <textarea
              className="textarea"
              value={paymentEdit.notes}
              onChange={(e) => setPaymentEdit({ ...paymentEdit, notes: e.target.value })}
            />
          </Field>
        </Modal>
      ) : null}

      {/* --- re-price or re-state a subscription --------------------------- */}
      {/*
        One dialog for a subscription: adjust what the family owes and record
        money against it in the same place. They were two buttons on every row
        and two dialogs, but they are the same conversation — "what does this
        family owe, and what have they paid?" — so they are one form now.
      */}
      {editingSubscription ? (
        <Modal
          title={t('admin.finance.editSubscriptionFor', {
            name: `${editingSubscription.child?.firstName ?? ''} ${editingSubscription.child?.lastName ?? ''}`.trim(),
          })}
          onClose={() => setEditingSubscription(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setEditingSubscription(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={saveSubscription.isPending || Number(payForm.amount) > liveRemaining + 0.001}
                onClick={() => saveSubscription.mutate()}
              >
                {saveSubscription.isPending ? t('common.saving') : t('common.save')}
              </button>
            </>
          }
        >
          {/* --- taking money, first: it is what this dialog is opened for -- */}
          {liveRemaining > 0 ? (
            <>
              <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
                <Field
                  label={t('admin.finance.amount')}
                  hint={t('admin.finance.maxAmount', { amount: money(liveRemaining) })}
                  error={
                    Number(payForm.amount) > liveRemaining + 0.001
                      ? t('admin.finance.overRemaining', { amount: money(liveRemaining) })
                      : undefined
                  }
                >
                  <input
                    className="input num"
                    type="number"
                    min={0}
                    // A family can never pay more than they owe; anything above
                    // this would sit unallocated and overstate what was collected.
                    max={liveRemaining}
                    step={0.01}
                    autoFocus
                    value={payForm.amount}
                    onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })}
                  />
                </Field>

                <Field label={t('admin.finance.method')}>
                  <select
                    className="select"
                    value={payForm.method}
                    onChange={(e) => setPayForm({ ...payForm, method: e.target.value as PaymentMethod })}
                  >
                    {METHODS.map((method) => (
                      <option key={method} value={method}>
                        {t(`payments.methods.${method}`)}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <Field label={t('admin.finance.paidAt')}>
                <input
                  className="input num"
                  type="date"
                  value={payForm.paidAt}
                  onChange={(e) => setPayForm({ ...payForm, paidAt: e.target.value })}
                />
              </Field>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={payForm.notify}
                  onChange={(e) => setPayForm({ ...payForm, notify: e.target.checked })}
                />
                {t('admin.finance.notifyParent')}
              </label>
            </>
          ) : (
            <Alert kind="success">{t('admin.finance.alreadySettled')}</Alert>
          )}

          {/* --- and the terms behind it ----------------------------------- */}
          <div className="card-head" style={{ marginTop: 18 }}>
            <span className="card-title">{t('admin.finance.subscriptionSection')}</span>
          </div>

          <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
            {/* The plan comes from the child's team, so it is shown but not
                changed here — moving a whole team's price is a job for the
                prices screen, not for one family's row. */}
            <Field label={t('admin.groups.pricePlan')}>
              <input className="input" value={planLabel} readOnly disabled />
            </Field>

            {/* The admin's own discount only. The brother/sister discount is
                worked out by the server and added on top, so typing here can
                never wipe it out. */}
            <Field label={t('admin.finance.extraDiscount')}>
              <input
                className="input num"
                type="number"
                min={0}
                step={0.01}
                value={subscriptionEdit.extraDiscount}
                onChange={(e) => setSubscriptionEdit({ ...subscriptionEdit, extraDiscount: Number(e.target.value) })}
              />
            </Field>
          </div>

          {subscriptionEdit.siblingDiscount > 0 ? (
            <p className="small muted" style={{ marginTop: 0 }}>
              {t('admin.finance.siblingDiscountNote', { amount: money(subscriptionEdit.siblingDiscount) })}
            </p>
          ) : null}

        </Modal>
      ) : null}

    </div>
  );
}
