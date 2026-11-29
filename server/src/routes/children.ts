import { Router } from 'express';
import { z } from 'zod';
import { familyPaymentSelect } from '../services/receipts';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { assertChildAccess, requireAuth } from '../middleware/auth';
import { setPlayerPhone } from '../services/player-account';
import { getActiveSeason, suggestGroupsForChild } from '../services/season';
import { getUpcomingPractices } from '../services/schedule';
import { alertIfDuplicateChild } from '../services/duplicates';

/**
 * A parent sees and creates their own children here. Placing a child into a
 * group and enrolling them is still done by the club — those write
 * operations live under /api/admin/children.
 */
export const childrenRouter = Router();
childrenRouter.use(requireAuth);

const GRADES = [
  'GAN_HOVA',
  'G1',
  'G2',
  'G3',
  'G4',
  'G5',
  'G6',
  'G7',
  'G8',
  'G9',
  'G10',
] as const;

const childInput = z.object({
  firstName: z.string().trim().min(2).max(60),
  lastName: z.string().trim().min(2).max(60),
  birthDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  gender: z.enum(['MALE', 'FEMALE']),
  grade: z.enum(GRADES),
  nationalId: z.string().trim().max(20).nullable().optional(),
  medicalNotes: z.string().trim().max(1000).nullable().optional(),
});

// ---------------------------------------------------------------------------
// GET /api/children — the signed-in parent children
// ---------------------------------------------------------------------------
childrenRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const season = await getActiveSeason();

    const children = await prisma.child.findMany({
      where: { parentId: req.user!.id, isActive: true, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: {
        enrollments: {
          where: season ? { seasonId: season.id } : {},
          include: {
            group: {
              include: { practices: { where: { isActive: true }, orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] } },
            },
            subscription: { include: { installments: { orderBy: { sequence: 'asc' } } } },
          },
        },
        // The number this child signs in with, so the family can see whether
        // they have one and change it.
        playerAccount: { select: { phone: true } },
      },
    });

    res.json(serialize(children));
  })
);

// ---------------------------------------------------------------------------
// POST /api/children — the signed-in parent adds one of their own children
// ---------------------------------------------------------------------------
childrenRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const body = childInput.parse(req.body);

    const child = await prisma.child.create({
      data: {
        ...body,
        birthDate: body.birthDate ? new Date(body.birthDate) : null,
        parentId: req.user!.id,
      },
    });

    // Not awaited: the family's save does not wait on the club being told.
    void alertIfDuplicateChild(child);

    res.status(201).json(serialize(child));
  })
);

// ---------------------------------------------------------------------------
// GET /api/children/:id
// ---------------------------------------------------------------------------
childrenRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    await assertChildAccess(req, req.params.id);

    const child = await prisma.child.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        enrollments: {
          include: {
            group: { include: { practices: { orderBy: [{ dayOfWeek: 'asc' }] } } },
            season: true,
            subscription: {
              include: {
                installments: { orderBy: { sequence: 'asc' } },
                payments: { select: familyPaymentSelect },
                pricePlan: true,
              },
            },
          },
        },
      },
    });

    res.json(serialize(child));
  })
);

// ---------------------------------------------------------------------------
// PATCH /api/children/:id — a family corrects its own child
//
// Families could add a child and never touch them again, so a name typed
// wrong on the way in stayed wrong until an admin was asked to fix it. These
// are the family's own details about their own child.
//
// Deliberately not here: the team, which is the club's decision and carries a
// subscription, and medical notes, which a coach relies on and belong with
// the health declaration rather than a free-text box that can be quietly
// emptied.
// ---------------------------------------------------------------------------
childrenRouter.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    await assertChildAccess(req, req.params.id);

    const body = childInput
      .pick({ firstName: true, lastName: true, birthDate: true, gender: true, grade: true })
      .partial()
      .extend({
        /**
         * The number this child signs in with.
         *
         * A login, not a contact detail: whoever holds it sees this child's
         * practices, games, attendance and card. Empty removes it. The clash
         * check in setPlayerPhone is what stops a number that already belongs
         * to somebody being taken over.
         */
        playerPhone: z.string().trim().max(20).nullable().optional().or(z.literal('')),
      })
      .parse(req.body);

    const { playerPhone, ...fields } = body;

    // Before the column writes: a number in use throws, and it should throw
    // before half the edit has been applied.
    if (playerPhone !== undefined) await setPlayerPhone(req.params.id, playerPhone || null);

    const child = await prisma.child.update({
      where: { id: req.params.id },
      data: {
        ...fields,
        ...(fields.birthDate !== undefined
          ? { birthDate: fields.birthDate ? new Date(fields.birthDate) : null }
          : {}),
      },
      include: { playerAccount: { select: { phone: true } } },
    });

    res.json(serialize(child));
  })
);

// ---------------------------------------------------------------------------
// GET /api/children/:id/suggested-groups — which groups this child may join
// ---------------------------------------------------------------------------
childrenRouter.get(
  '/:id/suggested-groups',
  asyncHandler(async (req, res) => {
    await assertChildAccess(req, req.params.id);

    const child = await prisma.child.findUniqueOrThrow({ where: { id: req.params.id } });
    const season = await getActiveSeason();
    if (!season) throw ApiError.badRequest('no_active_season');

    const groups = await suggestGroupsForChild({ grade: child.grade, gender: child.gender, seasonId: season.id });

    // Hide groups the child is already in.
    const existing = await prisma.enrollment.findMany({
      where: { childId: child.id, seasonId: season.id, status: { not: 'CANCELLED' } },
      select: { groupId: true },
    });
    const taken = new Set(existing.map((e) => e.groupId));

    res.json(serialize(groups.filter((g) => !taken.has(g.id))));
  })
);

// ---------------------------------------------------------------------------
// GET /api/children/:id/practices — this child upcoming sessions
// ---------------------------------------------------------------------------
childrenRouter.get(
  '/:id/practices',
  asyncHandler(async (req, res) => {
    await assertChildAccess(req, req.params.id);
    const query = z.object({ days: z.coerce.number().min(1).max(120).default(30) }).parse(req.query);

    const enrollments = await prisma.enrollment.findMany({
      where: { childId: req.params.id, status: { in: ['ACTIVE', 'PENDING'] } },
      select: { groupId: true },
    });

    const practices = await getUpcomingPractices(
      enrollments.map((e) => e.groupId),
      new Date(),
      query.days
    );

    res.json(serialize(practices));
  })
);
