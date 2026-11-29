import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Child, Paged, Payment, User } from '../../api/types';
import { SendReceiptButton } from '../../components/SendReceiptButton';
import { useLocalized } from '../../hooks/useLocalized';
import { Page } from '../../components/Layout';
import { ChildSwitcher } from '../../components/ChildSwitcher';
import { Empty, ErrorNote, Loading, toLocalPhone } from '../../components/ui';
import { MarketingBadges } from '../../components/MarketingConsent';

/**
 * Every receipt one family has been given, child by child.
 *
 * The admin's side of the parent's own receipt history: the same receipts, the
 * same child picker, plus the one thing only the club can do — send a receipt
 * on WhatsApp after the fact (see SendReceiptButton).
 */
export function AdminFamilyReceipts() {
  const { parentId } = useParams<{ parentId: string }>();
  const [params] = useSearchParams();
  const { t } = useTranslation();
  const { money, date } = useLocalized();

  const [childId, setChildId] = useState<string | null>(params.get('child'));

  const parent = useQuery({
    queryKey: ['admin-parent', parentId],
    queryFn: () => api.get<Omit<User, 'children'> & { children: (Child & { deletedAt: string | null })[] }>(`/admin/parents/${parentId}`),
  });

  const payments = useQuery({
    queryKey: ['admin-family-receipts', parentId, childId],
    queryFn: () =>
      api.get<Paged<Payment>>('/admin/payments', { parentId, childId: childId ?? undefined, pageSize: 200 }),
  });

  if (parent.isLoading) return <Loading />;
  if (parent.isError) return <ErrorNote error={parent.error} />;

  const family = parent.data!;
  const children = family.children.filter((child) => !child.deletedAt);

  return (
    <Page
      title={family.fullName}
      subtitle={`${t('admin.finance.familyReceipts')} · ${toLocalPhone(family.phone)}`}
      actions={
        <Link to="/admin" className="btn btn-ghost btn-sm">
          {t('admin.title')}
        </Link>
      }
    >
      <div style={{ marginBottom: 12 }}>
        <MarketingBadges whatsapp={family.marketingWhatsapp} email={family.marketingEmail} />
      </div>

      {children.length > 1 ? (
        <div style={{ marginBottom: 16 }}>
          <ChildSwitcher children={children} selectedId={childId} onSelect={setChildId} />
        </div>
      ) : null}

      {payments.isLoading ? (
        <Loading />
      ) : payments.isError ? (
        <ErrorNote error={payments.error} />
      ) : payments.data!.items.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('payments.receipt')}</th>
                <th>{t('payments.paidAt')}</th>
                <th>{t('nav.children')}</th>
                <th>{t('payments.amount')}</th>
                <th>{t('payments.method')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {payments.data!.items.map((payment) => (
                <tr key={payment.id}>
                  <td className="num strong">
                    <Link to={`/admin/receipt/${payment.id}`} target="_blank">
                      {payment.receiptNumber ?? t('payments.viewReceipt')}
                    </Link>
                  </td>
                  <td className="num">{date(payment.paidAt)}</td>
                  <td>
                    {payment.subscription?.child?.firstName} {payment.subscription?.child?.lastName}
                  </td>
                  <td className="num strong">{money(payment.amount, payment.currency)}</td>
                  <td>{t(`payments.methods.${payment.method}`)}</td>
                  <td>
                    <SendReceiptButton payment={payment} parentName={family.fullName} />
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
      )}

    </Page>
  );
}
