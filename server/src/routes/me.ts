import { Router } from 'express';
import { z } from 'zod';
import { isEmailList, joinEmails } from '../lib/emails';
import { prisma } from '../prisma';
import { asyncHandler } from '../lib/http';
import { serialize, round2, toNumber } from '../lib/serialize';
import { requireAuth } from '../middleware/auth';
import { loadReceipt } from '../services/receipts';
import { getUpcomingPractices } from '../services/schedule';
import { getActiveSeason } from '../services/season';
import { revokeAllUserTokens } from '../lib/tokens';

export const meRouter = Router();
meRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/me — profile
// ---------------------------------------------------------------------------
meRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.user!.id },
      select: {
        id: true,
        phone: true,
        fullName: true,
        email: true,
        role: true,
        locale: true,
        createdAt: true,
        lastLogin: true,
        marketingWhatsapp: true,
        marketingEmail: true,
        marketingConsentAt: true,
      },
    });
    res.json(serialize(user));
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/me — a parent edits their own name / email / language
// ---------------------------------------------------------------------------
meRouter.patch(
  '/',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        fullName: z.string().trim().min(2).max(120).optional(),
        email: z.string().trim().max(400).refine((v) => v === '' || isEmailList(v), 'invalid_email').nullable().optional(),
        locale: z.enum(['he']).optional(),
        /// Direct marketing from the association, per channel.
        marketingWhatsapp: z.boolean().optional(),
        marketingEmail: z.boolean().optional(),
      })
      .parse(req.body);

    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: {
        fullName: body.fullName,
        email: body.email === undefined ? undefined : joinEmails(body.email),
        locale: body.locale,
        marketingWhatsapp: body.marketingWhatsapp,
        marketingEmail: body.marketingEmail,
        // A changed answer is a new record of consent.
        marketingConsentAt:
          body.marketingWhatsapp !== undefined || body.marketingEmail !== undefined ? new Date() : undefined,
      },
      select: { id: true, phone: true, fullName: true, email: true, role: true, locale: true, marketingWhatsapp: true, marketingEmail: true },
    });

    res.json(serialize(user));
  })
);

// ---------------------------------------------------------------------------
// POST /api/me/logout-all — kill every session (e.g. lost phone)
// ---------------------------------------------------------------------------
meRouter.post(
  '/logout-all',
  asyncHandler(async (req, res) => {
    await revokeAllUserTokens(req.user!.id);
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// GET /api/me/dashboard — one call that fills the whole אזור אישי
//
// Optional ?childId= filters everything to a single child, which is how the
// parent switches between children in the UI.
// ---------------------------------------------------------------------------
meRouter.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        childId: z.string().optional(),
        days: z.coerce.number().min(1).max(120).default(21),
      })
      .parse(req.query);

    const parentId = req.user!.id;
    const season = await getActiveSeason();

    const children = await prisma.child.findMany({
      where: { parentId, isActive: true, deletedAt: null, ...(query.childId ? { id: query.childId } : {}) },
      orderBy: { createdAt: 'asc' },
      include: {
        enrollments: {
          where: season ? { seasonId: season.id } : {},
          include: {
            group: { include: { practices: { where: { isActive: true }, orderBy: [{ dayOfWeek: 'asc' }] } } },
            subscription: {
              include: { installments: { orderBy: { sequence: 'asc' } }, pricePlan: true },
            },
          },
        },
      },
    });

    // --- money roll-up ------------------------------------------------------
    let totalDue = 0;
    let totalPaid = 0;
    let overdueCount = 0;
    let nextDueDate: Date | null = null;

    for (const child of children) {
      for (const enrollment of child.enrollments) {
        const subscription = enrollment.subscription;
        if (!subscription || subscription.status === 'CANCELLED') continue;

        totalDue = round2(totalDue + toNumber(subscription.totalAmount));

        for (const installment of subscription.installments) {
          totalPaid = round2(totalPaid + toNumber(installment.paidAmount));

          const settled = installment.status === 'PAID' || installment.status === 'CANCELLED';
          if (settled) continue;

          if (installment.dueDate < new Date()) overdueCount += 1;
          if (!nextDueDate || installment.dueDate < nextDueDate) nextDueDate = installment.dueDate;
        }
      }
    }

    // --- upcoming practices -------------------------------------------------
    const groupIds = [
      ...new Set(
        children.flatMap((child) =>
          child.enrollments.filter((e) => e.status === 'ACTIVE' || e.status === 'PENDING').map((e) => e.groupId)
        )
      ),
    ];

    const practices = await getUpcomingPractices(groupIds, new Date(), query.days);

    // Tag each practice with the children it belongs to, so a parent filtering
    // by child sees only the relevant sessions.
    const childrenByGroup = new Map<string, { id: string; name: string }[]>();
    for (const child of children) {
      for (const enrollment of child.enrollments) {
        const list = childrenByGroup.get(enrollment.groupId) ?? [];
        list.push({ id: child.id, name: `${child.firstName} ${child.lastName}` });
        childrenByGroup.set(enrollment.groupId, list);
      }
    }

    const practicesWithChildren = practices.map((practice) => ({
      ...practice,
      children: childrenByGroup.get(practice.groupId) ?? [],
    }));

    // --- announcements ------------------------------------------------------
    const announcements = await prisma.announcement.findMany({
      where: {
        publishedAt: { not: null, lte: new Date() },
        OR: [{ audience: 'ALL' }, { audience: 'GROUP', groupId: { in: groupIds } }],
      },
      orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
      take: 10,
    });

    // --- recent schedule changes worth surfacing ----------------------------
    const recentChanges = await prisma.scheduleChange.findMany({
      where: { groupId: { in: groupIds }, originalDate: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { group: { select: { nameAr: true, nameHe: true, color: true } } },
    });

    res.json(
      serialize({
        season,
        children,
        practices: practicesWithChildren,
        announcements,
        recentChanges,
        summary: {
          childrenCount: children.length,
          activeEnrollments: children.reduce(
            (sum, c) => sum + c.enrollments.filter((e) => e.status === 'ACTIVE').length,
            0
          ),
          totalDue,
          totalPaid,
          remaining: round2(Math.max(0, totalDue - totalPaid)),
          overdueCount,
          nextDueDate,
          upcomingPracticeCount: practicesWithChildren.filter((p) => p.status !== 'CANCELLED').length,
        },
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/me/notifications — what the club sent this parent
// ---------------------------------------------------------------------------
meRouter.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const notifications = await prisma.notificationLog.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, template: true, body: true, status: true, channel: true, sentAt: true, createdAt: true },
    });
    res.json(serialize(notifications));
  })
);

// ---------------------------------------------------------------------------
// GET /api/me/receipts/:paymentId — one receipt, for the family it belongs to
//
// The WhatsApp notice links here, so the id travels through a message and out
// to a phone. That makes the ownership check the whole security of this route:
// a payment id alone must never be enough to read someone's receipt, which is
// why the lookup is constrained to the caller's own children rather than
// fetched by id and checked afterwards.
// ---------------------------------------------------------------------------
meRouter.get(
  '/receipts/:paymentId',
  asyncHandler(async (req, res) => {
    /*
     * Deliberately not narrowed to children the family still has.
     *
     * The money screens are, because a bill for a child the club removed is
     * not a bill. A receipt is the opposite: proof of money already handed
     * over, linked to from a WhatsApp message that may be months old, and
     * refusing to open it because the child has since left would be refusing
     * someone their own record of a payment they made.
     */
    res.json(await loadReceipt(req.params.paymentId, { subscription: { child: { parentId: req.user!.id } } }));
  })
);
