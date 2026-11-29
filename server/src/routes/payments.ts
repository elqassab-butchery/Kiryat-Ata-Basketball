import { Router, raw } from 'express';
import { z } from 'zod';
import { env } from '../env';
import { familyPaymentSelect, newestReceiptFirst } from '../services/receipts';
import { prisma } from '../prisma';
import { ownChildren } from '../lib/scope';
import { ApiError, asyncHandler, queryBoolean } from '../lib/http';
import { serialize, toNumber } from '../lib/serialize';
import { assertChildAccess, requireAuth } from '../middleware/auth';
import { applyPaymentToInstallments, getSubscriptionBalance } from '../services/billing';
import { getPaymentProvider, isOnlinePaymentEnabled } from '../services/payment-provider';

export const paymentsRouter = Router();

// ---------------------------------------------------------------------------
// POST /api/payments/webhook — provider callback (מסלקה, later)
//
// Mounted before requireAuth: the provider has no session. It needs the raw
// body to verify the signature, hence the raw parser.
// ---------------------------------------------------------------------------
paymentsRouter.post(
  '/webhook',
  raw({ type: '*/*' }),
  asyncHandler(async (req, res) => {
    if (!isOnlinePaymentEnabled()) {
      res.status(404).json({ error: { code: 'online_payments_disabled' } });
      return;
    }

    const provider = getPaymentProvider();
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);

    const result = await provider.handleWebhook(rawBody, req.headers);

    const payment = await prisma.payment.findFirst({ where: { providerRef: result.reference } });
    if (!payment) {
      // Unknown reference — acknowledge so the provider stops retrying, but log it.
      // eslint-disable-next-line no-console
      console.warn('[payments] webhook for unknown reference', result.reference);
      res.json({ ok: true, matched: false });
      return;
    }

    if (payment.status === 'COMPLETED') {
      // Providers retry; applying twice would double-credit the family.
      res.json({ ok: true, duplicate: true });
      return;
    }

    if (result.status === 'COMPLETED') {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'COMPLETED', paidAt: new Date(), providerPayload: result.raw as object },
      });
      await applyPaymentToInstallments(payment.subscriptionId, toNumber(payment.amount));
    } else if (result.status === 'FAILED') {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'FAILED', providerPayload: result.raw as object },
      });
    }

    res.json({ ok: true });
  })
);

paymentsRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/payments — the family payment history
// ---------------------------------------------------------------------------
paymentsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z.object({ childId: z.string().optional() }).parse(req.query);

    const payments = await prisma.payment.findMany({
      where: {
        // Receipts only: a voided payment has no receipt to open.
        status: 'COMPLETED',
        subscription: { child: ownChildren(req.user!.id, query.childId) },
      },
      orderBy: newestReceiptFirst,
      select: {
        ...familyPaymentSelect,
        subscription: {
          include: {
            child: { select: { id: true, firstName: true, lastName: true } },
            enrollment: { include: { group: { select: { nameAr: true, nameHe: true, color: true } } } },
          },
        },
        installment: { select: { sequence: true, dueDate: true } },
      },
    });

    res.json(serialize(payments));
  })
);

// ---------------------------------------------------------------------------
// GET /api/payments/installments — everything the family still owes
// ---------------------------------------------------------------------------
paymentsRouter.get(
  '/installments',
  asyncHandler(async (req, res) => {
    const query = z.object({ childId: z.string().optional(), onlyOpen: queryBoolean }).parse(
      req.query
    );

    const installments = await prisma.installment.findMany({
      where: {
        subscription: {
          status: { not: 'CANCELLED' },
          child: ownChildren(req.user!.id, query.childId),
        },
        ...(query.onlyOpen ? { status: { in: ['PENDING', 'OVERDUE', 'PARTIALLY_PAID'] } } : {}),
      },
      orderBy: [{ dueDate: 'asc' }],
      include: {
        subscription: {
          include: {
            child: { select: { id: true, firstName: true, lastName: true } },
            enrollment: { include: { group: { select: { nameAr: true, nameHe: true, color: true } } } },
          },
        },
      },
    });

    res.json(serialize(installments));
  })
);

// ---------------------------------------------------------------------------
// POST /api/payments/checkout — start an online payment
//
// While PAYMENT_PROVIDER=manual this returns instructions instead of a URL, so
// the UI can show the club bank details and a "pay the coach" note.
// ---------------------------------------------------------------------------
paymentsRouter.post(
  '/checkout',
  asyncHandler(async (req, res) => {
    const body = z.object({ installmentId: z.string().optional(), subscriptionId: z.string() }).parse(req.body);

    const subscription = await prisma.subscription.findUnique({
      where: { id: body.subscriptionId },
      include: { child: { include: { parent: true } }, installments: { orderBy: { sequence: 'asc' } } },
    });

    if (!subscription) throw ApiError.notFound('subscription_not_found');
    await assertChildAccess(req, subscription.childId);

    const installment = body.installmentId
      ? subscription.installments.find((i) => i.id === body.installmentId)
      : subscription.installments.find((i) => i.status !== 'PAID' && i.status !== 'CANCELLED');

    if (!installment) throw ApiError.badRequest('nothing_to_pay');

    const amount = toNumber(installment.amount) - toNumber(installment.paidAmount);
    if (amount <= 0) throw ApiError.badRequest('installment_already_paid');

    if (!isOnlinePaymentEnabled()) {
      // Manual mode: hand the UI what it needs to explain how to pay.
      const settings = await prisma.siteSetting.findUnique({ where: { key: 'payment_instructions' } });
      res.json({
        manual: true,
        redirectUrl: null,
        amount,
        currency: subscription.currency,
        instructions: settings?.value ?? null,
      });
      return;
    }

    const provider = getPaymentProvider();
    const session = await provider.createCheckout({
      subscriptionId: subscription.id,
      installmentId: installment.id,
      amount,
      currency: subscription.currency,
      description: `${subscription.child.firstName} ${subscription.child.lastName} - ${installment.sequence}`,
      payer: {
        name: subscription.child.parent.fullName,
        phone: subscription.child.parent.phone,
        email: subscription.child.parent.email,
      },
      returnUrl: env.PAYMENT_RETURN_URL,
    });

    // Record the attempt so the webhook can find it by reference.
    await prisma.payment.create({
      data: {
        subscriptionId: subscription.id,
        installmentId: installment.id,
        amount,
        currency: subscription.currency,
        method: 'MASLAKA',
        status: 'PENDING',
        providerRef: session.reference,
      },
    });

    res.json({ manual: false, redirectUrl: session.redirectUrl, reference: session.reference, amount });
  })
);

// ---------------------------------------------------------------------------
// GET /api/payments/summary — headline numbers for the personal area
// ---------------------------------------------------------------------------
paymentsRouter.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const subscriptions = await prisma.subscription.findMany({
      where: { child: ownChildren(req.user!.id), status: { not: 'CANCELLED' } },
      select: { id: true },
    });

    const balances = await Promise.all(subscriptions.map((s) => getSubscriptionBalance(s.id)));

    res.json({
      total: balances.reduce((sum, b) => sum + b.total, 0),
      paid: balances.reduce((sum, b) => sum + b.paid, 0),
      remaining: balances.reduce((sum, b) => sum + b.remaining, 0),
      overdueCount: balances.reduce((sum, b) => sum + b.overdueCount, 0),
      onlinePaymentsEnabled: isOnlinePaymentEnabled(),
    });
  })
);
