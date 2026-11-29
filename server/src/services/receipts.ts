import type { Prisma } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { siteUrl } from '../lib/sport-context';
import { round2, serialize, toNumber } from '../lib/serialize';
import { formatReceiptSerial } from './billing';
import { paymentMethodLabel, receiptNoticeAmount, receiptNoticeMessage } from './messages';
import { sendWhatsApp, type SendMessageResult } from './whatsapp';

/**
 * The payment fields a family sees about their own payments.
 *
 * Not the whole row: the admin's internal note, who recorded it, and the raw
 * payment-provider payload are the club's records, not the family's.
 */
export const familyPaymentSelect = {
  id: true,
  subscriptionId: true,
  installmentId: true,
  amount: true,
  currency: true,
  method: true,
  status: true,
  paidAt: true,
  receiptNumber: true,
  receiptSerial: true,
  createdAt: true,
} satisfies Prisma.PaymentSelect;

/**
 * Receipts newest first, by receipt number: 0019/5, then 0019/4, and so on.
 *
 * The number is the order they were handed out. The payment date is not — a
 * payment can be recorded today for money taken weeks ago — so it only orders
 * the paper-era payments, which carry no electronic number and follow after.
 */
export const newestReceiptFirst = [
  { receiptSerial: { sort: 'desc', nulls: 'last' } },
  { paidAt: 'desc' },
  { createdAt: 'desc' },
] satisfies Prisma.PaymentOrderByWithRelationInput[];

/**
 * One receipt, as the receipt page shows it.
 *
 * Shared by the family's view and the admin's copy, so the two can never
 * disagree about what a receipt says. The caller supplies the constraint that
 * decides who may read it — for a family that is the whole security of the
 * route, so it goes into the lookup itself rather than being checked after.
 */
export async function loadReceipt(paymentId: string, scope: Prisma.PaymentWhereInput = {}) {
  const payment = await prisma.payment.findFirst({
    where: { ...scope, id: paymentId, status: 'COMPLETED' },
    include: {
      subscription: {
        include: {
          child: { select: { firstName: true, lastName: true, parent: { select: { fullName: true } } } },
          enrollment: { select: { group: { select: { nameAr: true, nameHe: true } } } },
          installments: { select: { amount: true, paidAmount: true } },
        },
      },
    },
  });

  if (!payment) throw ApiError.notFound('receipt_not_found');

  // What is still owed on this subscription, so the receipt closes the loop
  // the same way the paper one does.
  const billed = payment.subscription.installments.reduce((sum, i) => sum + toNumber(i.amount), 0);
  const paid = payment.subscription.installments.reduce((sum, i) => sum + toNumber(i.paidAmount), 0);

  return serialize({
    id: payment.id,
    receiptSerial: formatReceiptSerial(payment.receiptSerial),
    receiptNumber: payment.receiptNumber,
    paidAt: payment.paidAt,
    amount: round2(toNumber(payment.amount)),
    currency: payment.currency,
    method: payment.method,
    parentName: payment.subscription.child.parent.fullName,
    childName: `${payment.subscription.child.firstName} ${payment.subscription.child.lastName}`,
    groupNameAr: payment.subscription.enrollment?.group?.nameAr ?? '',
    groupNameHe: payment.subscription.enrollment?.group?.nameHe ?? '',
    remaining: round2(Math.max(0, billed - paid)),
  });
}

/**
 * Sends the family the WhatsApp notice for one receipt, with the link to it.
 *
 * Used when the payment is recorded, and again whenever an admin sends a
 * receipt later — one that was recorded with the notice switched off, or one
 * the family says never arrived. Both go out exactly the same way.
 */
export async function sendReceiptWhatsApp(paymentId: string): Promise<SendMessageResult> {
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, status: 'COMPLETED' },
    include: { subscription: { include: { child: { include: { parent: true } }, season: { select: { sportId: true } } } } },
  });
  if (!payment) throw ApiError.notFound('receipt_not_found');

  const { child } = payment.subscription;
  const parent = child.parent;
  const amount = toNumber(payment.amount);

  const result = await sendWhatsApp({
    to: parent.phone,
    userId: parent.id,
    template: 'receipt_notice',
    body: receiptNoticeMessage(
      {
        parentName: parent.fullName,
        childName: `${child.firstName} ${child.lastName}`,
        amount,
        currency: payment.currency,
        method: payment.method,
        receiptNumber: payment.receiptNumber,
        receiptUrl: siteUrl(`/app/receipt/${payment.id}`, payment.subscription.season.sportId),
      }
    ),
    contentSid: env.TWILIO_RECEIPT_TEMPLATE_SID || undefined,
    // {{1}} receipt no., {{2}} who paid, {{3}} amount, {{4}} method,
    // {{5}} the payment id the template's button appends to the URL.
    contentVariables: env.TWILIO_RECEIPT_TEMPLATE_SID
      ? {
          '1': payment.receiptNumber || '—',
          '2': parent.fullName,
          '3': receiptNoticeAmount(amount, payment.currency),
          '4': paymentMethodLabel(payment.method),
          '5': payment.id,
        }
      : undefined,
  });

  // Marks the receipt as sent, so the admin can see which still need sending
  // and is asked before sending one a second time. A simulated send (no
  // Twilio configured) reached nobody, so it does not count.
  if (result.ok && !result.simulated) {
    await prisma.payment.update({ where: { id: payment.id }, data: { receiptSentAt: new Date() } });
  }

  return result;
}
