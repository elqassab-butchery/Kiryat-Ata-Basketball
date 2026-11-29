import type { PaymentPlan, Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { buildInstallmentSchedule, computePricing, type PricingBreakdown } from './billing';

/**
 * Creating a subscription is the same job whether the admin registers a family
 * at the gym or a parent signs up online, so it lives here rather than in a
 * route. Enrolment, subscription and instalments are written in one
 * transaction — a subscription without its instalments would show a family as
 * owing nothing.
 */

/// The group's own price plan, falling back to the season default.
export async function resolvePricePlan(groupId: string, seasonId: string) {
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

export interface CreateSubscriptionInput {
  childId: string;
  groupId: string;
  seasonId: string;
  plan: PaymentPlan;
  /// Overrides the group's plan — lets the admin put one child on the league price.
  pricePlanId?: string | null;
  notes?: string;
}

export async function createSubscriptionForChild(input: CreateSubscriptionInput): Promise<{
  subscription: Prisma.SubscriptionGetPayload<{ include: { installments: true } }>;
  pricing: PricingBreakdown;
}> {
  const child = await prisma.child.findUnique({ where: { id: input.childId } });
  if (!child) throw ApiError.notFound('child_not_found');

  const group = await prisma.group.findUnique({ where: { id: input.groupId } });
  if (!group) throw ApiError.notFound('group_not_found');

  // No grade or gender check: only admins place children, and they may put a
  // child on any team — a younger player moving up, a girl on a mixed squad.

  const season = await prisma.season.findUniqueOrThrow({ where: { id: input.seasonId } });

  const pricePlan = input.pricePlanId
    ? await prisma.pricePlan.findUniqueOrThrow({ where: { id: input.pricePlanId } })
    : await resolvePricePlan(input.groupId, input.seasonId);

  const existing = await prisma.enrollment.findUnique({
    where: { childId_groupId_seasonId: { childId: input.childId, groupId: input.groupId, seasonId: input.seasonId } },
    include: { subscription: true },
  });

  if (existing?.subscription && existing.subscription.status !== 'CANCELLED') {
    throw ApiError.conflict('already_enrolled');
  }

  const pricing = await computePricing({
    pricePlan,
    plan: input.plan,
    parentId: child.parentId,
    seasonId: input.seasonId,
  });

  const schedule = buildInstallmentSchedule({
    totalAmount: pricing.totalAmount,
    registrationFee: pricing.registrationFee,
    installmentCount: pricing.installmentCount,
    intervalMonths: pricePlan.installmentIntervalMonths,
    seasonStart: season.startDate,
  });

  const subscription = await prisma.$transaction(async (tx) => {
    const enrollment = existing
      ? await tx.enrollment.update({ where: { id: existing.id }, data: { status: 'ACTIVE', leftAt: null } })
      : await tx.enrollment.create({
          data: { childId: input.childId, groupId: input.groupId, seasonId: input.seasonId, status: 'ACTIVE' },
        });

    return tx.subscription.create({
      data: {
        childId: input.childId,
        enrollmentId: enrollment.id,
        seasonId: input.seasonId,
        pricePlanId: pricePlan.id,
        plan: pricing.plan,
        status: 'AWAITING_PAYMENT',
        baseAmount: pricing.baseAmount,
        discountAmount: pricing.discountAmount,
        surchargeAmount: pricing.surchargeAmount,
        totalAmount: pricing.totalAmount,
        currency: pricing.currency,
        notes: input.notes,
        installments: {
          create: schedule.map((item) => ({
            sequence: item.sequence,
            dueDate: item.dueDate,
            amount: item.amount,
          })),
        },
      },
      include: { installments: { orderBy: { sequence: 'asc' } } },
    });
  });

  return { subscription, pricing };
}
