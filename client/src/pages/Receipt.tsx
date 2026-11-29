import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useLocalized } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { ErrorNote, Loading } from '../components/ui';

/**
 * A payment receipt, laid out like the club's paper receipt book.
 *
 * This is where the WhatsApp notice points. A family reaches it by tapping the
 * link, logging in with their number if they are not already, and it prints
 * straight from the browser if they want it on paper — which is why the layout
 * stays close to the book they have always been handed rather than looking like
 * another app screen.
 *
 * The registered name is used in the header rather than the friendly club name:
 * a receipt names the legal entity that took the money.
 */

const REGISTERED_NAME = 'עירוני קריית אתא';
const ASSOCIATION_NUMBER = '580000000';

interface ReceiptData {
  id: string;
  receiptSerial: string | null;
  receiptNumber: string | null;
  paidAt: string;
  amount: number;
  currency: string;
  method: string;
  parentName: string;
  childName: string;
  groupNameAr: string;
  groupNameHe: string;
  remaining: number;
}

/// `copy` is the admin's view of any family's receipt; otherwise it is the
/// signed-in family's own.
export function ReceiptPage({ copy = false }: { copy?: boolean }) {
  const { paymentId } = useParams<{ paymentId: string }>();
  const { t } = useTranslation();
  const { money, date } = useLocalized();

  const receipt = useQuery({
    queryKey: [copy ? 'admin-receipt' : 'my-receipt', paymentId],
    queryFn: () => api.get<ReceiptData>(copy ? `/admin/payments/${paymentId}/receipt` : `/me/receipts/${paymentId}`),
    enabled: Boolean(paymentId),
    retry: false,
  });

  if (receipt.isLoading) return <Loading />;
  if (receipt.isError) return <ErrorNote error={receipt.error} />;

  const r = receipt.data!;
  const group = r.groupNameHe;

  const rows: [string, string][] = [
    // A paper-book number only: an electronic receipt's number is its serial,
    // already shown in the band above.
    ...(r.receiptNumber && r.receiptNumber !== r.receiptSerial
      ? ([[t('receipt.number'), r.receiptNumber]] as [string, string][])
      : []),
    [t('receipt.from'), r.parentName],
    [t('receipt.child'), r.childName],
    [t('receipt.group'), group],
    [t('receipt.method'), t(`payments.methods.${r.method}`, { defaultValue: r.method })],
    [t('receipt.date'), date(r.paidAt)],
  ];

  return (
    <Page title={t('receipt.title')}>
      <div className="receipt">
        <header className="receipt-head">
          {/* Logo on the left, matching the printed book. */}
          <img src="/favicon-192.png" alt={REGISTERED_NAME} className="receipt-logo" />
          <div>
            <h2>{REGISTERED_NAME}</h2>
            <p>{t('receipt.legalName')}</p>
            <p>
              {t('receipt.registration')} {ASSOCIATION_NUMBER}
            </p>
          </div>
        </header>

        <div className="receipt-band">
          {/* The serial identifies this receipt; the typed number, when there is
              one, is the paper book it corresponds to. */}
          <strong>
            {/* Older payments predate the electronic series and carry only the
                hand-written book number, which is shown in the table below. */}
            {t('receipt.title')}
            {r.receiptSerial ? ` ${t('receipt.serial')} ${r.receiptSerial}` : ''}
          </strong>
          <span>
            {t('receipt.date')}: {date(r.paidAt)}
          </span>
        </div>

        <table className="receipt-table">
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>{value}</td>
              </tr>
            ))}
            <tr className="receipt-total">
              <th scope="row">{t('receipt.total')}</th>
              <td>{money(r.amount, r.currency)}</td>
            </tr>
            <tr>
              <th scope="row">{t('receipt.remaining')}</th>
              <td>{money(r.remaining, r.currency)}</td>
            </tr>
          </tbody>
        </table>

        <footer className="receipt-foot">{t('receipt.footer')}</footer>
      </div>

      {/* Hidden when printing — the page itself is the document. */}
      <div className="row receipt-actions" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}>
          {t('common.print')}
        </button>
      </div>
    </Page>
  );
}
