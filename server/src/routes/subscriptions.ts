import { Router } from 'express';
import { z } from 'zod';
import { familyPaymentSelect } from '../services/receipts';
import { prisma } from '../prisma';
import { ownChildren } from '../lib/scope';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { assertChildAccess, requireAdmin, requireAuth } from '../middleware/auth';
import { assertGroupHasCapacity, requireActiveSeason } from '../services/season';
import { buildInstallmentSchedule, computePricing, getSubscriptionBalance } from '../services/billing';

export const subscriptionsRouter = Router();
subscriptionsRouter.use(requireAuth);

const planSchema = z.enum(['FULL', 'INSTALLMENTS']);

/// Resolves the price plan for a group: its own, or the season default.
async function resolvePricePlan(groupId: string, seasonId: string) {
  const group = await prisma.group.findUnique({ where: { id: groupId }, include: { pricePlan: true } });
  if (!group) throw ApiError.notFound('group_not_found');

  if (group.pricePlan && group.pricePlan.isActive) return group.pricePlan;

  const fallback = await prisma.pricePlan.findFirst({
    where: { seasonId, isActive: true },
    orderBy: { createdAt: 'asc' },
  });

  if (!fallback) throw ApiError.badRequest('no_price_plan');
  return fallback;
}

// ---------------------------------------------------------------------------
// POST /api/subscriptions/preview — what will this cost?
//
// Called live from the registration form as the parent toggles between paying
// in full and paying quarterly.
// ---------------------------------------------------------------------------
subscriptionsRouter.post(
  '/preview',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const body = z.object({ childId: z.string(), groupId: z.string(), plan: planSchema }).parse(req.body);
    await assertChildAccess(req, body.childId);

    const season = await requireActiveSeason();
    const pricePlan = await resolvePricePlan(body.groupId, season.id);

    const child = await prisma.child.findUniqueOrThrow({ where: { id: body.childId }, select: { parentId: true } });

    const pricing = await computePricing({
      pricePlan,
      plan: body.plan,
      parentId: child.parentId,
      seasonId: season.id,
    });

    const schedule = buildInstallmentSchedule({
      totalAmount: pricing.totalAmount,
      registrationFee: pricing.registrationFee,
      installmentCount: pricing.installmentCount,
      intervalMonths: pricePlan.installmentIntervalMonths,
      seasonStart: season.startDate,
    });

    res.json(serialize({ pricing, schedule, pricePlan }));
  })
);

// ---------------------------------------------------------------------------
// POST /api/subscriptions — enrol a child in a group and open the subscription
// ---------------------------------------------------------------------------
subscriptionsRouter.post(
  '/',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const body = z
      .object({ childId: z.string(), groupId: z.string(), plan: planSchema, notes: z.string().max(500).optional() })
      .parse(req.body);

    await assertChildAccess(req, body.childId);

    const season = await requireActiveSeason();
    if (!season.registrationOpen && req.user!.role !== 'ADMIN') {
      throw ApiError.badRequest('registration_closed');
    }

    const child = await prisma.child.findUniqueOrThrow({ where: { id: body.childId } });

    // Admin only, so any team is allowed whatever the child's grade or gender.
    const group = await prisma.group.findUniqueOrThrow({ where: { id: body.groupId } });

    await assertGroupHasCapacity(body.groupId);

    const existing = await prisma.enrollment.findUnique({
      where: { childId_groupId_seasonId: { childId: body.childId, groupId: body.groupId, seasonId: season.id } },
    });
    if (existing && existing.status !== 'CANCELLED') throw ApiError.conflict('already_enrolled');

    const pricePlan = await resolvePricePlan(body.groupId, season.id);
    const pricing = await computePricing({
      pricePlan,
      plan: body.plan,
      parentId: child.parentId,
      seasonId: season.id,
    });

    const schedule = buildInstallmentSchedule({
      totalAmount: pricing.totalAmount,
      registrationFee: pricing.registrationFee,
      installmentCount: pricing.installmentCount,
      intervalMonths: pricePlan.installmentIntervalMonths,
      seasonStart: season.startDate,
    });

    // Enrollment, subscription and instalments must all exist or none of them.
    const result = await prisma.$transaction(async (tx) => {
      const enrollment = existing
        ? await tx.enrollment.update({ where: { id: existing.id }, data: { status: 'PENDING', leftAt: null } })
        : await tx.enrollment.create({
            data: { childId: body.childId, groupId: body.groupId, seasonId: season.id, status: 'PENDING' },
          });

      const subscription = await tx.subscription.create({
        data: {
          childId: body.childId,
          enrollmentId: enrollment.id,
          seasonId: season.id,
          pricePlanId: pricePlan.id,
          plan: pricing.plan,
          status: 'AWAITING_PAYMENT',
          baseAmount: pricing.baseAmount,
          discountAmount: pricing.discountAmount,
          surchargeAmount: pricing.surchargeAmount,
          totalAmount: pricing.totalAmount,
          currency: pricing.currency,
          notes: body.notes,
          installments: {
            create: schedule.map((item) => ({
              sequence: item.sequence,
              dueDate: item.dueDate,
              amount: item.amount,
            })),
          },
        },
        include: { installments: { orderBy: { sequence: 'asc' } }, enrollment: { include: { group: true } } },
      });

      return subscription;
    });

    res.status(201).json(serialize({ subscription: result, pricing }));
  })
);

// ---------------------------------------------------------------------------
// GET /api/subscriptions — every subscription in the family
// ---------------------------------------------------------------------------
subscriptionsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = z.object({ childId: z.string().optional() }).parse(req.query);

    const subscriptions = await prisma.subscription.findMany({
      where: {
        child: ownChildren(req.user!.id, query.childId),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        child: { select: { id: true, firstName: true, lastName: true } },
        season: { select: { id: true, nameAr: true, nameHe: true } },
        pricePlan: true,
        installments: { orderBy: { sequence: 'asc' } },
        payments: { orderBy: { paidAt: 'desc' }, select: familyPaymentSelect },
        enrollment: { include: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } } },
      },
    });

    // The subscription's note is the admin's, not the family's.
    const withBalances = await Promise.all(
      subscriptions.map(async ({ notes: _notes, ...subscription }) => ({
        ...subscription,
        balance: await getSubscriptionBalance(subscription.id),
      }))
    );

    res.json(serialize(withBalances));
  })
);

// ---------------------------------------------------------------------------
// GET /api/subscriptions/:id
// ---------------------------------------------------------------------------
subscriptionsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const subscription = await prisma.subscription.findUnique({
      where: { id: req.params.id },
      include: {
        child: true,
        season: true,
        pricePlan: true,
        installments: { orderBy: { sequence: 'asc' } },
        payments: { orderBy: { paidAt: 'desc' }, select: familyPaymentSelect },
        enrollment: { include: { group: true } },
      },
    });

    if (!subscription) throw ApiError.notFound('subscription_not_found');
    await assertChildAccess(req, subscription.childId);

    const { notes: _notes, ...visible } = subscription;
    res.json(serialize({ ...visible, balance: await getSubscriptionBalance(subscription.id) }));
  })
);

// ---------------------------------------------------------------------------
// POST /api/subscriptions/:id/cancel — a parent withdraws a child
//
// Cancels the subscription and voids anything still unpaid. Money already
// received stays on the record; refunds are handled by the admin.
// ---------------------------------------------------------------------------
subscriptionsRouter.post(
  '/:id/cancel',
  requireAdmin,
  asyncHandler(async (req, res) => {
    const body = z.object({ reason: z.string().max(500).optional() }).parse(req.body ?? {});

    const subscription = await prisma.subscription.findUnique({ where: { id: req.params.id } });
    if (!subscription) throw ApiError.notFound('subscription_not_found');
    await assertChildAccess(req, subscription.childId);

    await prisma.$transaction([
      prisma.installment.updateMany({
        where: { subscriptionId: subscription.id, status: { in: ['PENDING', 'OVERDUE'] } },
        data: { status: 'CANCELLED' },
      }),
      prisma.subscription.update({
        where: { id: subscription.id },
        data: { status: 'CANCELLED', notes: body.reason ?? subscription.notes },
      }),
      prisma.enrollment.update({
        where: { id: subscription.enrollmentId },
        data: { status: 'CANCELLED', leftAt: new Date() },
      }),
    ]);

    res.json({ ok: true });
  })
);
