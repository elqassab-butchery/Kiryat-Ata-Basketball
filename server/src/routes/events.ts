import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { assertChildAccess, requireAuth } from '../middleware/auth';

/**
 * A parent's view of the games calendar: home/away games for their children's
 * groups, and — for away games — their own answer to the ride sign-up.
 */
export const eventsRouter = Router();
eventsRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// GET /api/events — every game of the parent's children (past year + upcoming)
// ---------------------------------------------------------------------------
eventsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parentId = req.user!.id;

    const enrollments = await prisma.enrollment.findMany({
      where: { child: { parentId, isActive: true, deletedAt: null }, status: { in: ['ACTIVE', 'PENDING'] } },
      select: { groupId: true },
    });
    const groupIds = [...new Set(enrollments.map((e) => e.groupId))];

    if (groupIds.length === 0) {
      res.json([]);
      return;
    }

    const events = await prisma.event.findMany({
      where: {
        groupId: { in: groupIds },
        // Every game of the past year as well as the upcoming ones: a parent
        // sees all of their children's games, and the screen splits them into
        // upcoming and played.
        date: { gte: new Date(Date.now() - 365 * 24 * 60 * 60 * 1000) },
      },
      orderBy: [{ date: 'asc' }, { time: 'asc' }],
      include: {
        group: { select: { id: true, nameAr: true, nameHe: true, color: true } },
        // Only this family's own answers — another family's choice is not this parent's business.
        rides: { where: { child: { parentId } }, select: { id: true, childId: true, choice: true, notes: true } },
      },
    });

    res.json(serialize(events));
  })
);

// ---------------------------------------------------------------------------
// POST /api/events/:id/ride — this child's answer to an away game's ride
// ---------------------------------------------------------------------------
eventsRouter.post(
  '/:id/ride',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        childId: z.string(),
        choice: z.enum(['RIDE', 'SELF']),
        notes: z.string().trim().max(300).nullable().optional(),
      })
      .parse(req.body);

    await assertChildAccess(req, body.childId);

    const event = await prisma.event.findUnique({ where: { id: req.params.id } });
    if (!event) throw ApiError.notFound('event_not_found');
    if (event.type !== 'AWAY_GAME') throw ApiError.badRequest('ride_only_for_away_games');

    const enrolled = await prisma.enrollment.findFirst({
      where: { childId: body.childId, groupId: event.groupId, status: { in: ['ACTIVE', 'PENDING'] } },
    });
    if (!enrolled) throw ApiError.forbidden('child_not_in_group');

    const ride = await prisma.rideSignup.upsert({
      where: { eventId_childId: { eventId: event.id, childId: body.childId } },
      create: { eventId: event.id, childId: body.childId, choice: body.choice, notes: body.notes ?? null },
      update: { choice: body.choice, notes: body.notes ?? null },
    });

    res.status(201).json(serialize(ride));
  })
);
