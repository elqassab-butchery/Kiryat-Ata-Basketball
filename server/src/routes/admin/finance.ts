import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { Prisma } from '@prisma/client';
import { currentSportId } from '../../lib/sport-context';
import { ApiError, asyncHandler, queryBoolean } from '../../lib/http';
import { round2, serialize, toNumber } from '../../lib/serialize';
import {
  applyPaymentToInstallments,
  clubDueDates,
  deriveInstallmentStatus,
  splitWholeShekels,
  formatReceiptSerial,
  getSubscriptionBalance,
  markOverdueInstallments,
  nextReceiptSerial,
  reallocateSubscription,
  siblingDiscounts,
  syncSubscriptionStatus,
} from '../../services/billing';
import { env } from '../../env';
import { paymentReminderMessage } from '../../services/messages';
import { receiptEmail, sendEmail } from '../../services/email';
import { enqueueWhatsApp } from '../../services/outbox';
import { loadReceipt, newestReceiptFirst, sendReceiptWhatsApp } from '../../services/receipts';
import { sendDuePaymentReminders } from '../../services/reminders';

/// Subscriptions, instalments, payments and reminders.
export const adminFinanceRouter = Router();

// ===========================================================================
// Subscriptions
// ===========================================================================

/**
 * The last instant of a day given as "yyyy-MM-dd".
 *
 * A bare date parses as midnight, so using it as an upper bound excludes
 * everything that happened on that day. Anything carrying a time of its own
 * is left alone.
 */
function endOfDay(value: string): Date {
  const parsed = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) parsed.setUTCHours(23, 59, 59, 999);
  return parsed;
}

adminFinanceRouter.get(
  '/subscriptions',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        seasonId: z.string().optional(),
        groupId: z.string().optional(),
        status: z.enum(['DRAFT', 'AWAITING_PAYMENT', 'ACTIVE', 'COMPLETED', 'CANCELLED']).optional(),
        /// Only families who still owe money.
        unpaidOnly: queryBoolean,
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
      })
      .parse(req.query);

    const where = {
      // A removed family drops off this tab too; their subscription and its
      // payments stay in the database, reachable again if they are restored.
      child: { deletedAt: null },
      ...(query.seasonId ? { seasonId: query.seasonId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.groupId ? { enrollment: { groupId: query.groupId } } : {}),
      ...(query.unpaidOnly
        ? { installments: { some: { status: { in: ['PENDING' as const, 'OVERDUE' as const, 'PARTIALLY_PAID' as const] } } } }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.subscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          child: { include: { parent: { select: { id: true, fullName: true, phone: true } } } },
          enrollment: { include: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } } },
          installments: { orderBy: { sequence: 'asc' } },
          pricePlan: { select: { nameAr: true, nameHe: true } },
        },
      }),
      prisma.subscription.count({ where }),
    ]);

    const siblings = await siblingDiscounts(items.map((s) => s.id));

    const withBalances = items.map((subscription) => {
      const paid = subscription.installments.reduce((sum, i) => sum + toNumber(i.paidAmount), 0);
      const totalAmount = toNumber(subscription.totalAmount);
      const remaining = round2(Math.max(0, totalAmount - paid));
      return {
        ...subscription,
        /// The automatic brother/sister share of `discountAmount`; the rest is
        /// the admin's own extra discount.
        siblingDiscount: siblings.get(subscription.id) ?? 0,
        // Settled purely on the money, independent of the workflow status, so a
        // family that owes nothing reads "paid" even if an admin left the
        // subscription in some other state.
        settled: remaining <= 0.001,
        balance: {
          total: round2(totalAmount),
          paid: round2(paid),
          remaining,
          overdueCount: subscription.installments.filter((i) => i.status === 'OVERDUE').length,
        },
      };
    });

    /*
     * Children who have no subscription row at all.
     *
     * They are enrolled in a team but were never billed, so they used to be
     * invisible on this tab — which made "who has not paid?" impossible to
     * answer from this screen, since the children missing entirely are exactly
     * the ones who have paid nothing. They are returned separately rather than
     * faked into `items`, because there is no subscription to act on: the only
     * sensible next step for one of these is to create the subscription.
     */
    const unbilled =
      query.unpaidOnly || query.status
        ? []
        : await prisma.child.findMany({
            where: {
              isActive: true,
              deletedAt: null,
              subscriptions: { none: {} },
              ...(query.groupId ? { enrollments: { some: { groupId: query.groupId } } } : {}),
            },
            orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
            select: {
              id: true,
              firstName: true,
              lastName: true,
              parent: { select: { id: true, fullName: true, phone: true } },
              enrollments: {
                where: { status: { in: ['ACTIVE', 'PENDING'] } },
                select: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
              },
            },
          });

    res.json(
      serialize({
        items: withBalances,
        unbilled: unbilled.map((child) => ({
          id: child.id,
          firstName: child.firstName,
          lastName: child.lastName,
          parent: child.parent,
          groups: child.enrollments.map((e) => e.group),
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
      })
    );
  })
);

adminFinanceRouter.get(
  '/subscriptions/:id',
  asyncHandler(async (req, res) => {
    const subscription = await prisma.subscription.findUnique({
      where: { id: req.params.id },
      include: {
        child: { include: { parent: true } },
        enrollment: { include: { group: true } },
        season: true,
        pricePlan: true,
        installments: { orderBy: { sequence: 'asc' } },
        payments: { orderBy: { paidAt: 'desc' }, include: { recordedBy: { select: { fullName: true } } } },
      },
    });

    if (!subscription) throw ApiError.notFound('subscription_not_found');
    res.json(serialize({ ...subscription, balance: await getSubscriptionBalance(subscription.id) }));
  })
);

export const subscriptionChangeSchema = z
  .object({
    status: z.enum(['DRAFT', 'AWAITING_PAYMENT', 'ACTIVE', 'COMPLETED', 'CANCELLED']).optional(),
    discountAmount: z.number().min(0).optional(),
    /// The admin's own discount, on top of the automatic sibling discount.
    /// Preferred over discountAmount, which is the combined figure.
    extraDiscount: z.number().min(0).max(100000).optional(),
    /// The snapshot annual price. Set to re-price this one family.
    baseAmount: z.number().min(0).max(100000).optional(),
    surchargeAmount: z.number().min(0).max(100000).optional(),
    /// Move the subscription onto a different price plan (e.g. the league one).
    pricePlanId: z.string().optional(),
    plan: z.enum(['FULL', 'INSTALLMENTS']).optional(),
    notes: z.string().max(1000).nullable().optional(),
    /// Regenerates unpaid instalments from the new total.
    rebuildSchedule: z.boolean().optional(),
  });

/**
 * Applies an admin's change to a subscription's price, discount or plan, then
 * rebuilds the unpaid instalments and re-spreads the payments over them.
 * Shared by the edit route and any one-off correction, so both behave alike.
 */
export async function changeSubscription(id: string, body: z.infer<typeof subscriptionChangeSchema>) {
  const existing = await prisma.subscription.findUnique({
    where: { id },
    include: { installments: true, pricePlan: true, season: true },
  });
  if (!existing) throw ApiError.notFound('subscription_not_found');

  // Switching plan pulls the new plan's price in as the default base, so
  // moving a child onto the league plan does not also mean retyping 3500.
  let pricePlan = existing.pricePlan;
  if (body.pricePlanId && body.pricePlanId !== existing.pricePlanId) {
    const next = await prisma.pricePlan.findUnique({ where: { id: body.pricePlanId } });
    if (!next) throw ApiError.notFound('price_plan_not_found');
    pricePlan = next;
  }

  const planChanged = pricePlan.id !== existing.pricePlanId;
  const newBase = body.baseAmount ?? (planChanged ? toNumber(pricePlan.annualAmount) : toNumber(existing.baseAmount));
  const newPlan = body.plan ?? existing.plan;
  const newSurcharge =
    body.surchargeAmount ??
    (body.plan && body.plan !== existing.plan
      ? newPlan === 'INSTALLMENTS' && pricePlan.allowInstallments
        ? toNumber(pricePlan.installmentSurcharge)
        : 0
      : toNumber(existing.surchargeAmount));

  // The admin's extra discount is added to the sibling discount the family is
  // entitled to, never put in its place.
  const requestedDiscount =
    body.extraDiscount !== undefined
      ? ((await siblingDiscounts([existing.id])).get(existing.id) ?? 0) + body.extraDiscount
      : body.discountAmount ?? toNumber(existing.discountAmount);
  const newDiscount = Math.min(round2(requestedDiscount), newBase);
  const newTotal = round2(newBase - newDiscount + newSurcharge + toNumber(pricePlan.registrationFee));
  // Any of these moving changes what the family owes, so the schedule has to
  // be rebuilt whether or not the caller thought to ask for it.
  const moneyChanged =
    newBase !== toNumber(existing.baseAmount) ||
    newDiscount !== toNumber(existing.discountAmount) ||
    newSurcharge !== toNumber(existing.surchargeAmount) ||
    planChanged ||
    newPlan !== existing.plan;

  await prisma.$transaction(async (tx) => {
    if (body.rebuildSchedule || moneyChanged) {
      /*
       * Re-spread what is still owed, leaving paid money where it is.
       *
       * The club collects on four fixed dates, so a price change does not
       * add or move dates — it changes how much falls on the ones still to
       * come. An instalment already settled keeps its face value; the rest
       * share the outstanding balance in whole shekels, each one absorbing
       * whatever has already been paid against it.
       *
       * Rebuilding from scratch instead used to keep a part-paid instalment
       * at its old face value and pile the whole difference onto the dates
       * behind it, so correcting one family's total from 2,000 to 2,500 gave
       * them 458.33, then 708.34, then 708.33.
       */
      const all = await tx.installment.findMany({
        where: { subscriptionId: existing.id, status: { not: 'CANCELLED' } },
        orderBy: { sequence: 'asc' },
        select: { id: true, amount: true, paidAmount: true, dueDate: true },
      });

      const settled = all.filter((i) => toNumber(i.paidAmount) >= toNumber(i.amount) - 0.001);
      const open = all.filter((i) => !settled.includes(i));

      const settledFace = round2(settled.reduce((sum, i) => sum + toNumber(i.amount), 0));
      const paidOnOpen = round2(open.reduce((sum, i) => sum + toNumber(i.paidAmount), 0));
      const owed = round2(Math.max(0, newTotal - settledFace - paidOnOpen));

      if (open.length > 0) {
        const shares = splitWholeShekels(owed, open.length);

        for (const [index, installment] of open.entries()) {
          const amount = round2(toNumber(installment.paidAmount) + shares[index]);
          await tx.installment.update({
            where: { id: installment.id },
            data: {
              amount,
              status: deriveInstallmentStatus(amount, toNumber(installment.paidAmount), installment.dueDate),
            },
          });
        }
      } else if (owed > 0) {
        /*
         * Every date is settled and the price went up, so there is nowhere to
         * put the difference. One more instalment on the last of the club's
         * dates, rather than reopening a payment the family has already made.
         */
        const calendar = clubDueDates(existing.season.startDate);
        await tx.installment.create({
          data: {
            subscriptionId: existing.id,
            sequence: all.length + 1,
            dueDate: calendar[calendar.length - 1],
            amount: owed,
          },
        });
      }
    }
    return tx.subscription.update({
      where: { id: existing.id },
      data: {
        pricePlanId: pricePlan.id,
        plan: newPlan,
        baseAmount: newBase,
        discountAmount: newDiscount,
        surchargeAmount: newSurcharge,
        totalAmount: newTotal,
        notes: body.notes,
      },
      include: { installments: { orderBy: { sequence: 'asc' } } },
    });
  });

  // Payments already recorded have to be spread over the new schedule, and
  // the status re-derived from it — a price rise can take a settled family
  // back to owing money.
  if (moneyChanged || body.rebuildSchedule) await reallocateSubscription(existing.id);

  // An explicit status from the admin wins over the derived one; that is how a
  // family gets forced back to "awaiting payment" after a mistaken payment.
  if (body.status) {
    await prisma.subscription.update({ where: { id: existing.id }, data: { status: body.status } });
  } else if (!moneyChanged && !body.rebuildSchedule) {
    await syncSubscriptionStatus(existing.id);
  }

  const fresh = await prisma.subscription.findUnique({
    where: { id: existing.id },
    include: { installments: { orderBy: { sequence: 'asc' } } },
  });

  return serialize({ ...fresh, balance: await getSubscriptionBalance(existing.id) });
}

/**
 * Adjusts a subscription after the fact.
 *
 * Everything an admin typed or chose at signup can be corrected here: the price
 * itself, which price plan it follows, full-payment vs instalments, the
 * discount, the status and the note. The price is a snapshot taken at signup —
 * that is deliberate, so a later price rise does not silently rewrite what
 * families were quoted — which is exactly why re-pricing one family needs an
 * explicit way in.
 *
 * An explicit `status` is honoured as given, so an admin can force a
 * subscription back to "awaiting payment". Without one, the money decides.
 */
adminFinanceRouter.patch(
  '/subscriptions/:id',
  asyncHandler(async (req, res) => {
    const body = subscriptionChangeSchema.parse(req.body);
    res.json(await changeSubscription(req.params.id, body));
  })
);

// ===========================================================================
// Payments — recording money received
// ===========================================================================

adminFinanceRouter.get(
  '/payments',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        from: z.string().optional(),
        to: z.string().optional(),
        method: z.enum(['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER', 'MASLAKA', 'OTHER']).optional(),
        /// One family's receipts, or one child's within it.
        parentId: z.string().optional(),
        childId: z.string().optional(),
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
      })
      .parse(req.query);

    const where = {
      // Money received only. A voided payment is kept in the database as an
      // audit trail, but listing it here alongside real receipts made the
      // ledger read as though the club had taken money it had given back —
      // and the reversal is already reflected in the family's balance.
      status: 'COMPLETED' as const,
      ...(query.method ? { method: query.method } : {}),
      ...(query.parentId || query.childId
        ? {
            subscription: {
              child: {
                ...(query.parentId ? { parentId: query.parentId } : {}),
                ...(query.childId ? { id: query.childId } : {}),
              },
            },
          }
        : {}),
      ...(query.from || query.to
        ? {
            paidAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              /*
               * To the end of the closing day, not its first instant.
               *
               * A date picker hands over "2026-10-09", which parses as
               * midnight — so asking for the 2nd to the 9th silently left
               * out everything taken on the 9th, which is the day the person
               * asking is most likely to care about.
               */
              ...(query.to ? { lte: endOfDay(query.to) } : {}),
            },
          }
        : {}),
    };

    /*
     * What came in each month, over the whole ledger.
     *
     * Deliberately not narrowed by the date range: these are the shortcuts
     * for picking a range, so a month must still be listed when the current
     * range excludes it. Grouped in SQL because the browser only holds one
     * page of receipts and cannot add up the months it was never sent.
     */
    // Raw SQL is not narrowed by the scoped client, so the sport is joined in by hand.
    const sportId = currentSportId();
    const sportFilter = sportId
      ? Prisma.sql`AND se."sportId" = ${sportId}`
      : Prisma.empty;
    const byMonth = await prisma.$queryRaw<{ month: string; amount: number; count: bigint }[]>`
      SELECT to_char(p."paidAt", 'YYYY-MM') AS month,
             SUM(p."amount")::float8        AS amount,
             COUNT(*)                       AS count
      FROM "Payment" p
      JOIN "Subscription" su ON su."id" = p."subscriptionId"
      JOIN "Season" se ON se."id" = su."seasonId"
      WHERE p."status" = 'COMPLETED' ${sportFilter}
      GROUP BY month
      ORDER BY month DESC`;

    const [items, total, sum] = await Promise.all([
      prisma.payment.findMany({
        where,
        orderBy: newestReceiptFirst,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          subscription: {
            include: {
              child: { include: { parent: { select: { fullName: true, phone: true } } } },
              enrollment: { include: { group: { select: { nameAr: true, nameHe: true } } } },
              // Only to work out what the family still owes; stripped from the
              // response below rather than shipped to the browser.
              installments: { select: { amount: true, paidAmount: true } },
            },
          },
          installment: { select: { sequence: true, dueDate: true } },
          recordedBy: { select: { fullName: true } },
        },
      }),
      prisma.payment.count({ where }),
      prisma.payment.aggregate({ where, _sum: { amount: true } }),
    ]);

    /*
     * Each receipt carries what is still outstanding on that subscription.
     *
     * It answers the question the ledger otherwise cannot — "this family paid
     * 250, so how much is left?" — without making the admin cross-reference
     * the subscriptions tab. It is the balance as of now, not as of the moment
     * the payment was taken, so two receipts for the same child show the same
     * figure.
     */
    const withRemaining = items.map((payment) => {
      // A payment always belongs to a subscription, so this is never absent.
      const { installments, ...subscription } = payment.subscription;
      const paidSoFar = installments.reduce((acc, i) => acc + toNumber(i.paidAmount), 0);
      const owed = toNumber(subscription.totalAmount);

      return {
        ...payment,
        subscription,
        subscriptionRemaining: round2(Math.max(0, owed - paidSoFar)),
      };
    });

    res.json(
      serialize({
        items: withRemaining,
        total,
        page: query.page,
        pageSize: query.pageSize,
        totalAmount: sum._sum.amount ?? 0,
        byMonth: byMonth.map((row) => ({ month: row.month, amount: row.amount, count: Number(row.count) })),
      })
    );
  })
);

/// The club's copy of any receipt — the same page the family was sent.
adminFinanceRouter.get(
  '/payments/:id/receipt',
  asyncHandler(async (req, res) => {
    res.json(await loadReceipt(req.params.id));
  })
);

/**
 * Sends a receipt to the family on WhatsApp after the fact: one recorded with
 * the notice switched off, or one the family says never arrived.
 */
adminFinanceRouter.post(
  '/payments/:id/send-receipt',
  asyncHandler(async (req, res) => {
    const result = await sendReceiptWhatsApp(req.params.id);
    if (!result.ok) throw new ApiError(502, 'receipt_send_failed');
    res.json({ ok: true, simulated: result.simulated, receiptSentAt: new Date().toISOString() });
  })
);

/// Records a payment received offline and applies it to the oldest instalments.
adminFinanceRouter.post(
  '/payments',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        subscriptionId: z.string(),
        installmentId: z.string().optional(),
        amount: z.number().positive().max(100000),
        method: z.enum(['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER', 'MASLAKA', 'OTHER']).default('CASH'),
        paidAt: z.string().optional(),
        notes: z.string().max(500).optional(),
        /// Send the family a WhatsApp confirmation.
        notify: z.boolean().default(true),
      })
      .parse(req.body);

    const subscription = await prisma.subscription.findUnique({
      where: { id: body.subscriptionId },
      include: {
        child: { include: { parent: true } },
        enrollment: { include: { group: true } },
      },
    });
    if (!subscription) throw ApiError.notFound('subscription_not_found');

    /*
     * A settled family cannot take another payment.
     *
     * There is nothing for it to pay off: the money would sit unallocated, the
     * ledger would show more collected than was ever billed, and the mistake is
     * invisible afterwards. Correcting an amount that was keyed in wrong is
     * what editing the existing payment is for. Raising the price re-opens a
     * balance, and with it this route.
     */
    const outstanding = await getSubscriptionBalance(subscription.id);
    if (outstanding.remaining <= 0.001) throw ApiError.badRequest('nothing_to_pay');

    // Never take more than is owed. Anything above the balance has no
    // instalment to land on: it would sit unallocated and make the ledger read
    // as though the club collected more than it ever billed.
    if (body.amount > outstanding.remaining + 0.001) {
      throw ApiError.badRequest('amount_exceeds_remaining', { remaining: outstanding.remaining });
    }

    // The receipt number is issued here, never typed: one running series in the
    // club's book/receipt format, so no two receipts can share a number.
    const receiptSerial = await nextReceiptSerial();
    const receiptNumber = formatReceiptSerial(receiptSerial);

    const payment = await prisma.payment.create({
      data: {
        subscriptionId: body.subscriptionId,
        installmentId: body.installmentId,
        amount: body.amount,
        currency: subscription.currency,
        method: body.method,
        status: 'COMPLETED',
        paidAt: body.paidAt ? new Date(body.paidAt) : new Date(),
        receiptNumber,
        receiptSerial,
        notes: body.notes,
        recordedById: req.user!.id,
      },
    });

    await applyPaymentToInstallments(body.subscriptionId, body.amount);
    const balance = await getSubscriptionBalance(body.subscriptionId);

    if (body.notify) {
      const parent = subscription.child.parent;
      const childName = `${subscription.child.firstName} ${subscription.child.lastName}`;

      // The receipt document goes by email: it is a record the family keeps,
      // and it stays there deliberately. Carrying a חשבונית over WhatsApp would
      // mean hosting it at a public media URL, where anyone holding the link
      // could read the family's payment details.
      if (parent.email) {
        const group = subscription.enrollment?.group;
        const groupName = group?.nameHe;

        const message = receiptEmail(
          {
            parentName: parent.fullName,
            childName,
            groupName: groupName ?? '',
            amount: body.amount,
            currency: subscription.currency,
            method: body.method,
            paidAt: payment.paidAt,
            remaining: balance.remaining,
            receiptNumber,
          }
        );

        void sendEmail({
          to: parent.email,
          subject: message.subject,
          text: message.text,
          html: message.html,
          template: 'receipt',
          userId: parent.id,
        });
      }

      // WhatsApp always carries the notice, email or not. It is the channel
      // families actually read, and for a family with no address on file it is
      // the only way they hear that the payment landed. The receipt itself is a
      // page in the app that the message links to — see sendReceiptWhatsApp.
      void sendReceiptWhatsApp(payment.id).catch((err) => {
        // eslint-disable-next-line no-console
        console.error('[receipt] WhatsApp notice failed', err);
      });
    }

    res.status(201).json(serialize({ payment, balance }));
  })
);

/**
 * Corrects a payment that was entered by hand: the amount, how it was paid,
 * when, or its note. The receipt number is issued by the server and is not
 * editable.
 *
 * Every one of those is typed in by an admin, so every one of them can be
 * mistyped. Changing the amount re-runs the whole allocation rather than
 * nudging the instalments, so a correction downwards releases the instalments
 * the original amount had covered.
 */
adminFinanceRouter.patch(
  '/payments/:id',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        amount: z.number().positive().max(100000).optional(),
        method: z.enum(['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER', 'MASLAKA', 'OTHER']).optional(),
        paidAt: z.string().optional(),
        notes: z.string().max(500).nullable().optional(),
      })
      .parse(req.body);

    const existing = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!existing) throw ApiError.notFound('payment_not_found');
    // A voided payment is history — reviving it by edit would silently
    // resurrect money the admin deliberately reversed.
    if (existing.status !== 'COMPLETED') throw ApiError.badRequest('payment_not_editable');

    const payment = await prisma.payment.update({
      where: { id: existing.id },
      data: {
        amount: body.amount,
        method: body.method,
        paidAt: body.paidAt ? new Date(body.paidAt) : undefined,
        notes: body.notes,
      },
    });

    // The amount or the ordering may have moved, and allocation is
    // oldest-payment-first, so replay the lot.
    await reallocateSubscription(existing.subscriptionId);

    res.json(serialize({ payment, balance: await getSubscriptionBalance(existing.subscriptionId) }));
  })
);

adminFinanceRouter.delete(
  '/payments/:id',
  asyncHandler(async (req, res) => {
    const payment = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!payment) throw ApiError.notFound('payment_not_found');

    // Reversing money is delicate: void the payment, then recompute the whole
    // subscription from the payments that remain. reallocateSubscription also
    // re-derives the subscription status, so voiding the only payment drops the
    // family back to "awaiting payment" instead of leaving it reading ACTIVE.
    await prisma.payment.update({ where: { id: payment.id }, data: { status: 'REFUNDED' } });
    await reallocateSubscription(payment.subscriptionId);

    res.json({ ok: true, balance: await getSubscriptionBalance(payment.subscriptionId) });
  })
);

// ===========================================================================
// Instalments
// ===========================================================================

adminFinanceRouter.get(
  '/installments',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        status: z.enum(['PENDING', 'PAID', 'PARTIALLY_PAID', 'OVERDUE', 'CANCELLED']).optional(),
        dueBefore: z.string().optional(),
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
      })
      .parse(req.query);

    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.dueBefore ? { dueDate: { lte: new Date(query.dueBefore) } } : {}),
      subscription: { status: { not: 'CANCELLED' as const } },
    };

    const [items, total] = await Promise.all([
      prisma.installment.findMany({
        where,
        orderBy: { dueDate: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          subscription: {
            include: {
              child: { include: { parent: { select: { fullName: true, phone: true } } } },
              enrollment: { include: { group: { select: { nameAr: true, nameHe: true } } } },
            },
          },
        },
      }),
      prisma.installment.count({ where }),
    ]);

    res.json(serialize({ items, total, page: query.page, pageSize: query.pageSize }));
  })
);

adminFinanceRouter.patch(
  '/installments/:id',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        dueDate: z.string().optional(),
        amount: z.number().min(0).optional(),
        status: z.enum(['PENDING', 'PAID', 'PARTIALLY_PAID', 'OVERDUE', 'CANCELLED']).optional(),
      })
      .parse(req.body);

    const installment = await prisma.installment.update({
      where: { id: req.params.id },
      data: { ...body, dueDate: body.dueDate ? new Date(body.dueDate) : undefined },
    });

    res.json(serialize(installment));
  })
);

/// Sends a WhatsApp reminder for every instalment due before a date.
adminFinanceRouter.post(
  '/installments/remind',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        dueBefore: z.string().optional(),
        installmentIds: z.array(z.string()).optional(),
        includeOverdue: z.boolean().default(true),
      })
      .parse(req.body ?? {});

    const installments = await prisma.installment.findMany({
      where: {
        ...(body.installmentIds ? { id: { in: body.installmentIds } } : {}),
        status: body.includeOverdue ? { in: ['PENDING', 'OVERDUE', 'PARTIALLY_PAID'] } : { in: ['PENDING'] },
        ...(body.dueBefore ? { dueDate: { lte: new Date(body.dueBefore) } } : {}),
        subscription: { status: { not: 'CANCELLED' } },
      },
      include: {
        subscription: {
          include: { child: { include: { parent: true } }, installments: { select: { id: true } } },
        },
      },
    });

    const messages = installments.map((installment) => {
      const parent = installment.subscription.child.parent;
      return {
        to: parent.phone,
        userId: parent.id,
        template: 'payment_reminder',
        body: paymentReminderMessage(
          {
            childName: `${installment.subscription.child.firstName} ${installment.subscription.child.lastName}`,
            amount: round2(toNumber(installment.amount) - toNumber(installment.paidAmount)),
            currency: installment.subscription.currency,
            dueDate: installment.dueDate,
            sequence: installment.sequence,
            total: installment.subscription.installments.length,
          }
        ),
        // This manual sweep was sending free-form text while the automatic one
        // in reminders.ts used the approved template, so in production every
        // message from this button would have been rejected with error 63016.
        contentSid: env.TWILIO_REMINDER_TEMPLATE_SID || undefined,
        // {{1}} child, {{2}} amount, {{3}} due date — as reminders.ts sends them.
        contentVariables: env.TWILIO_REMINDER_TEMPLATE_SID
          ? {
              '1': `${installment.subscription.child.firstName} ${installment.subscription.child.lastName}`,
              '2': `${round2(toNumber(installment.amount) - toNumber(installment.paidAmount)).toFixed(2)} ${installment.subscription.currency}`,
              // dd/MM/yyyy, matching the automatic sweep in reminders.ts. An
              // ISO date here meant the same template rendered "2026-09-01" or
              // "01/09/2026" depending on which path sent it.
              '3': `${String(installment.dueDate.getDate()).padStart(2, '0')}/${String(installment.dueDate.getMonth() + 1).padStart(2, '0')}/${installment.dueDate.getFullYear()}`,
            }
          : undefined,
      };
    });

    const queued = await enqueueWhatsApp(messages);
    res.json({ queued, candidates: installments.length });
  })
);

/// Runs the same automatic reminder sweep the hourly job uses, respecting the
/// same quiet period so a manual click cannot spam families.
adminFinanceRouter.post(
  '/installments/auto-remind',
  asyncHandler(async (_req, res) => {
    const result = await sendDuePaymentReminders();
    res.json(result);
  })
);

/// Housekeeping the admin can trigger by hand; also runs on a timer.
adminFinanceRouter.post(
  '/installments/refresh-overdue',
  asyncHandler(async (_req, res) => {
    const count = await markOverdueInstallments();
    res.json({ ok: true, updated: count });
  })
);
