import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { Payment } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { useToast } from '../context/ToastContext';
import { ConfirmDialog } from './ui';

/**
 * Sends a family its receipt on WhatsApp.
 *
 * Every send asks first: a message to a family cannot be taken back. A receipt
 * that already went out reads "already sent" instead, and its confirmation
 * says when — a family getting the same receipt twice is exactly what this is
 * here to prevent.
 */
export function SendReceiptButton({ payment, parentName }: { payment: Payment; parentName: string }) {
  const { t } = useTranslation();
  const { date } = useLocalized();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const send = useMutation({
    meta: { successMessage: t('admin.finance.receiptSent') },
    mutationFn: () => api.post(`/admin/payments/${payment.id}/send-receipt`, {}),
    onSuccess: () => {
      setConfirming(false);
      void queryClient.invalidateQueries({ queryKey: ['admin-payments'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-family-receipts'] });
    },
    onError: () => {
      setConfirming(false);
      toast.failure(t('errors.receipt_send_failed'));
    },
  });

  const sentAt = payment.receiptSentAt;

  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        style={sentAt ? { color: 'var(--accent-strong)' } : undefined}
        disabled={send.isPending}
        onClick={() => setConfirming(true)}
      >
        {sentAt ? t('admin.finance.alreadySent') : t('admin.finance.sendReceipt')}
      </button>

      {confirming ? (
        <ConfirmDialog
          title={sentAt ? t('admin.finance.resendTitle') : t('admin.finance.sendTitle')}
          message={
            sentAt
              ? t('admin.finance.resendConfirm', { number: payment.receiptNumber ?? '', name: parentName, date: date(sentAt) })
              : t('admin.finance.sendConfirm', { number: payment.receiptNumber ?? '', name: parentName })
          }
          confirmLabel={sentAt ? t('admin.finance.resend') : t('admin.finance.sendNow')}
          cancelLabel={t('common.cancel')}
          busy={send.isPending}
          onCancel={() => setConfirming(false)}
          onConfirm={() => send.mutate()}
        />
      ) : null}
    </>
  );
}
