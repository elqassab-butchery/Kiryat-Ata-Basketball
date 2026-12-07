import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { newestReceiptFirst } from '../../services/receipts';
import { prisma } from '../../prisma';
import { ON_THE_TEAM } from '../../services/enrolment';
import { asyncHandler } from '../../lib/http';
import { round2, serialize, toNumber } from '../../lib/serialize';
import { requireAdmin, requireAuth } from '../../middleware/auth';
import { getActiveSeason } from '../../services/season';
import { getBirthdaysToday } from '../../services/birthdays';
import { adminContentRouter } from './content';
import { adminPeopleRouter } from './people';
import { adminFinanceRouter } from './finance';
import { adminCommsRouter } from './comms';
import { adminAttendanceRouter } from './attendance';
import { adminEventsRouter } from './events';
import { adminConversationsRouter } from './conversations';
import { adminFormsRouter } from './forms';
import { adminRegistrationsRouter } from './registrations';
import { adminHomeworkRouter } from './homework';
import { staffFitnessRouter } from '../../services/fitness';
import { adminClubRouter } from './club';
import { adminCampsRouter } from './camps';
import { adminPayrollRouter } from './payroll';
import { adminHallsRouter } from './halls';

export const adminRouter = Router();

/**
 * The subscriptions the club's books are made of.
 *
 * Removing a family soft-deletes the children and leaves their subscriptions
 * as they were, so counting by status alone billed the club 51,000 for
 * eighteen children who are gone and listed their instalments as late. The
 * finance screen already left them out; the dashboard has to agree with it.
 */
const ON_THE_BOOKS: Prisma.SubscriptionWhereInput = {
  status: { not: 'CANCELLED' },
  child: { deletedAt: null },
};

// Everything below the admin prefix requires an admin session.
adminRouter.use(requireAuth, requireAdmin);

// ---------------------------------------------------------------------------
// GET /api/admin/stats — the dashboard headline numbers
// ---------------------------------------------------------------------------
adminRouter.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const query = z.object({ seasonId: z.string().optional() }).parse(req.query);

    const season = query.seasonId
      ? await prisma.season.findUnique({ where: { id: query.seasonId } })
      : await getActiveSeason();

    if (!season) {
      res.json({ season: null });
      return;
    }

    const [
      parentCount,
      childCount,
      groupCount,
      enrollments,
      subscriptions,
      paymentsSum,
      overdueCount,
      recentPayments,
      seasonInstallments,
    ] = await Promise.all([
      prisma.user.count({ where: { role: 'PARENT', isActive: true, deletedAt: null } }),
      prisma.child.count({ where: { isActive: true, deletedAt: null } }),
      prisma.group.count({ where: { seasonId: season.id, isActive: true } }),
      prisma.enrollment.count({ where: { seasonId: season.id, ...ON_THE_TEAM } }),
      prisma.subscription.findMany({
        where: { seasonId: season.id, ...ON_THE_BOOKS },
        select: { totalAmount: true, installments: { select: { paidAmount: true } } },
      }),
      prisma.payment.aggregate({
        where: { status: 'COMPLETED', subscription: { seasonId: season.id, ...ON_THE_BOOKS } },
        _sum: { amount: true },
      }),
      // Late is unpaid and past its date. Counting the OVERDUE status alone
      // missed every instalment a family had paid part of, which is most of them.
      prisma.installment.count({
        where: {
          status: { notIn: ['PAID', 'CANCELLED'] },
          dueDate: { lt: new Date() },
          subscription: { seasonId: season.id, ...ON_THE_BOOKS },
        },
      }),
      prisma.payment.findMany({
        where: { status: 'COMPLETED' },
        orderBy: newestReceiptFirst,
        take: 8,
        include: {
          subscription: { include: { child: { select: { firstName: true, lastName: true } } } },
        },
      }),
      // Every instalment due this season, for the month-by-month breakdown —
      // due date decides the month, not when (or whether) it was paid.
      prisma.installment.findMany({
        where: { subscription: { seasonId: season.id, ...ON_THE_BOOKS }, status: { not: 'CANCELLED' } },
        select: { dueDate: true, amount: true, paidAmount: true },
      }),
    ]);

    // How the season's money came in — cash above all, which the club counts
    // by hand — and the newest receipt handed out, whatever season it was for.
    const [byMethod, lastReceipt] = await Promise.all([
      prisma.payment.groupBy({
        by: ['method'],
        where: { status: 'COMPLETED', subscription: { seasonId: season.id, ...ON_THE_BOOKS } },
        _sum: { amount: true },
      }),
      prisma.payment.findFirst({
        where: { status: 'COMPLETED', receiptSerial: { not: null } },
        orderBy: { receiptSerial: 'desc' },
        include: { subscription: { include: { child: { select: { firstName: true, lastName: true } } } } },
      }),
    ]);

    const billed = subscriptions.reduce((sum, s) => sum + toNumber(s.totalAmount), 0);
    const collected = subscriptions.reduce(
      (sum, s) => sum + s.installments.reduce((inner, i) => inner + toNumber(i.paidAmount), 0),
      0
    );

    // Month-by-month expected vs collected, spanning the season (Sept -> June).
    // Every month in range shows even with nothing due, so a quiet month
    // reads as "nothing due" rather than silently vanishing from the list.
    const monthlyMap = new Map<string, { expected: number; collected: number }>();
    const cursor = new Date(season.startDate.getFullYear(), season.startDate.getMonth(), 1);
    const seasonEnd = new Date(season.endDate.getFullYear(), season.endDate.getMonth(), 1);
    while (cursor <= seasonEnd) {
      monthlyMap.set(`${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`, { expected: 0, collected: 0 });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    for (const installment of seasonInstallments) {
      const key = `${installment.dueDate.getFullYear()}-${String(installment.dueDate.getMonth() + 1).padStart(2, '0')}`;
      const bucket = monthlyMap.get(key) ?? { expected: 0, collected: 0 };
      bucket.expected += toNumber(installment.amount);
      bucket.collected += toNumber(installment.paidAmount);
      monthlyMap.set(key, bucket);
    }

    const monthly = [...monthlyMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, { expected, collected }]) => ({
        month,
        expected: round2(expected),
        collected: round2(collected),
        missing: round2(Math.max(0, expected - collected)),
      }));

    // Per-group occupancy, so the admin sees which groups are filling up.
    const groups = await prisma.group.findMany({
      where: { seasonId: season.id, isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: {
        id: true,
        nameAr: true,
        nameHe: true,
        color: true,
        capacity: true,
        _count: { select: { enrollments: { where: ON_THE_TEAM } } },
      },
    });

    res.json(
      serialize({
        season,
        totals: {
          parents: parentCount,
          children: childCount,
          groups: groupCount,
          enrollments,
          subscriptions: subscriptions.length,
        },
        money: {
          billed: round2(billed),
          collected: round2(collected),
          outstanding: round2(Math.max(0, billed - collected)),
          collectedAllTime: round2(toNumber(paymentsSum._sum.amount)),
          overdueInstallments: overdueCount,
          collectionRate: billed > 0 ? Math.round((collected / billed) * 100) : 0,
        },
        groups: groups.map((group) => ({
          id: group.id,
          nameAr: group.nameAr,
          nameHe: group.nameHe,
          color: group.color,
          capacity: group.capacity,
          enrolled: group._count.enrollments,
          fillRate: group.capacity > 0 ? Math.round((group._count.enrollments / group.capacity) * 100) : 0,
        })),
        recentPayments,
        collectedByMethod: byMethod
          .map((row) => ({ method: row.method, amount: round2(toNumber(row._sum.amount)) }))
          .sort((a, b) => b.amount - a.amount),
        lastReceipt,
        monthly,
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/birthdays/today — club-wide, so staff can send wishes
// ---------------------------------------------------------------------------
adminRouter.get(
  '/birthdays/today',
  asyncHandler(async (_req, res) => {
    res.json(serialize(await getBirthdaysToday()));
  })
);

// ---------------------------------------------------------------------------
// Illustrative history for the year-over-year chart.
//
// The club only started keeping its books in this system in 2026/2027, so the
// comparison would otherwise be a single lonely bar. These stand in for the
// seasons before that until the real figures are entered. Delete an entry the
// moment its season exists in the database — a real Season row always wins.
// ---------------------------------------------------------------------------
const DEMO_SEASON_HISTORY: Record<string, { billed: number; collected: number }> = {
  '2024/2025': { billed: 82000, collected: 74500 },
  '2025/2026': { billed: 96500, collected: 91000 },
};

// ---------------------------------------------------------------------------
// GET /api/admin/stats/seasons — billed vs collected per season, for the
// year-over-year comparison. Every season the club has ever run, oldest first,
// preceded by any illustrative season still standing in for missing history.
// ---------------------------------------------------------------------------
adminRouter.get(
  '/stats/seasons',
  asyncHandler(async (_req, res) => {
    const seasons = await prisma.season.findMany({ orderBy: { startDate: 'asc' } });

    const rows = await Promise.all(
      seasons.map(async (season) => {
        const subscriptions = await prisma.subscription.findMany({
          where: { seasonId: season.id, ...ON_THE_BOOKS },
          select: { totalAmount: true, installments: { select: { paidAmount: true } } },
        });

        const billed = subscriptions.reduce((sum, s) => sum + toNumber(s.totalAmount), 0);
        const collected = subscriptions.reduce(
          (sum, s) => sum + s.installments.reduce((inner, i) => inner + toNumber(i.paidAmount), 0),
          0
        );

        return {
          seasonId: season.id,
          nameAr: season.nameAr,
          nameHe: season.nameHe,
          isActive: season.isActive,
          billed: round2(billed),
          collected: round2(collected),
        };
      })
    );

    // Fill the gap in front of the recorded seasons. A label that already has a
    // real season is skipped, so this shrinks on its own as history arrives.
    const recorded = new Set(seasons.map((s) => s.nameHe));
    const placeholders = Object.entries(DEMO_SEASON_HISTORY)
      .filter(([label]) => !recorded.has(label))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, money]) => ({
        seasonId: `demo-${label.replace('/', '-')}`,
        nameAr: label,
        nameHe: label,
        isActive: false,
        isPlaceholder: true,
        billed: money.billed,
        collected: money.collected,
      }));

    res.json(serialize([...placeholders, ...rows.map((row) => ({ ...row, isPlaceholder: false }))]));
  })
);

adminRouter.use(adminContentRouter);
adminRouter.use(adminPeopleRouter);
adminRouter.use(adminFinanceRouter);
adminRouter.use(adminCommsRouter);
adminRouter.use(adminAttendanceRouter);
adminRouter.use(adminEventsRouter);
adminRouter.use(adminConversationsRouter);
adminRouter.use(adminFormsRouter);
adminRouter.use(adminRegistrationsRouter);
adminRouter.use(adminHomeworkRouter);
// Physical measurements for any team in the admin's sport.
adminRouter.use(staffFitnessRouter({ groupsWhere: () => ({}) }));
adminRouter.use(adminClubRouter);
adminRouter.use(adminCampsRouter);
adminRouter.use(adminPayrollRouter);
adminRouter.use(adminHallsRouter);
