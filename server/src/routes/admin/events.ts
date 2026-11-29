import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { ApiError, asyncHandler, queryBoolean } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { notifyEvent } from '../../services/notifications';
import { syncLeagueGames } from '../../services/league';
import { ON_THE_TEAM } from '../../services/enrolment';
import { rideList, setRideChoice } from '../../services/rides';
import { seedDemoCamps, seedDemoCoaches, seedDemoGames } from '../../services/demo-games';
import { isSuperAdmin } from '../../middleware/auth';

/// Home/away games and, for away games, the ride sign-up parents answer.
export const adminEventsRouter = Router();

const dateish = z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));
const timeish = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

adminEventsRouter.get(
  '/events',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ groupId: z.string().optional(), upcomingOnly: queryBoolean })
      .parse(req.query);

    const events = await prisma.event.findMany({
      where: {
        ...(query.groupId ? { groupId: query.groupId } : {}),
        ...(query.upcomingOnly ? { date: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } : {}),
      },
      orderBy: { date: 'desc' },
      take: 200,
      include: {
        group: {
          select: { id: true, nameAr: true, nameHe: true, color: true, _count: { select: { enrollments: { where: ON_THE_TEAM } } } },
        },
        rides: { select: { choice: true } },
        _count: { select: { rides: true } },
      },
    });

    // The ride at a glance: in the ride, coming alone, not answered yet.
    res.json(
      serialize(
        events.map(({ rides, ...event }) => {
          const inRide = rides.filter((r) => r.choice === 'RIDE').length;
          const self = rides.filter((r) => r.choice === 'SELF').length;
          const team = event.group._count.enrollments;
          return { ...event, rideSummary: { inRide, self, noAnswer: Math.max(0, team - inRide - self), team } };
        })
      )
    );
  })
);

/// Demo games and rides for every team that has no games yet, in every sport.
/// The super admin's button for the demo site; never touches a team that
/// already has games, and sends nothing.
adminEventsRouter.post(
  '/events/demo',
  asyncHandler(async (req, res) => {
    if (!isSuperAdmin(req.user)) throw ApiError.forbidden('super_admin_only');
    try {
      res.json({ ...(await seedDemoGames()), ...(await seedDemoCoaches()), ...(await seedDemoCamps()) });
    } catch (err) {
      console.error('[demo] games failed', err);
      throw new ApiError(500, 'demo_games_failed', err instanceof Error ? err.message : String(err));
    }
  })
);

/// Copies every team's league games in now, rather than waiting for the
/// next scheduled sync. Never messages anyone.
adminEventsRouter.post(
  '/events/sync-league',
  asyncHandler(async (_req, res) => {
    res.json(await syncLeagueGames());
  })
);

const eventInput = z.object({
  groupId: z.string(),
  type: z.enum(['HOME_GAME', 'AWAY_GAME']),
  opponentAr: z.string().trim().max(120).nullable().optional(),
  opponentHe: z.string().trim().max(120).nullable().optional(),
  date: dateish,
  time: timeish,
  locationAr: z.string().trim().max(200).nullable().optional(),
  locationHe: z.string().trim().max(200).nullable().optional(),
  notesAr: z.string().trim().max(1000).nullable().optional(),
  notesHe: z.string().trim().max(1000).nullable().optional(),
  rideTime: timeish.nullable().optional(),
  rideLocationAr: z.string().trim().max(200).nullable().optional(),
  rideLocationHe: z.string().trim().max(200).nullable().optional(),
  /// The final score once played (ours, theirs); null clears it.
  ourScore: z.number().int().min(0).max(999).nullable().optional(),
  theirScore: z.number().int().min(0).max(999).nullable().optional(),
  /// Push it to every parent in the group over WhatsApp right away.
  notify: z.boolean().default(false),
});

adminEventsRouter.post(
  '/events',
  asyncHandler(async (req, res) => {
    const body = eventInput.parse(req.body);

    const event = await prisma.event.create({
      data: {
        groupId: body.groupId,
        type: body.type,
        opponentAr: body.opponentAr ?? null,
        opponentHe: body.opponentHe ?? null,
        date: new Date(body.date),
        time: body.time,
        locationAr: body.locationAr ?? null,
        locationHe: body.locationHe ?? null,
        notesAr: body.notesAr ?? null,
        notesHe: body.notesHe ?? null,
        // The ride only makes sense for an away game.
        rideTime: body.type === 'AWAY_GAME' ? (body.rideTime ?? null) : null,
        rideLocationAr: body.type === 'AWAY_GAME' ? (body.rideLocationAr ?? null) : null,
        rideLocationHe: body.type === 'AWAY_GAME' ? (body.rideLocationHe ?? null) : null,
        sendWhatsapp: body.notify,
        ourScore: body.ourScore ?? null,
        theirScore: body.theirScore ?? null,
      },
      include: { group: true },
    });

    let delivery = { queued: 0 };
    if (body.notify) delivery = await notifyEvent(event.id);

    res.status(201).json(serialize({ event, delivery }));
  })
);

adminEventsRouter.patch(
  '/events/:id',
  asyncHandler(async (req, res) => {
    const body = eventInput.partial().omit({ notify: true }).parse(req.body);

    const event = await prisma.event.update({
      where: { id: req.params.id },
      data: {
        ...body,
        date: body.date ? new Date(body.date) : undefined,
      },
    });

    res.json(serialize(event));
  })
);

// ---------------------------------------------------------------------------
// PUT /api/admin/events/:id/result — { ourScore, theirScore } a played game's
// final score; both null clears it.
// ---------------------------------------------------------------------------
/// Sports where a game cannot end level (overtime decides it).
const NO_DRAWS = new Set(['basketball']);

adminEventsRouter.put(
  '/events/:id/result',
  asyncHandler(async (req, res) => {
    const score = z.number().int().min(0).max(999).nullable();
    const body = z.object({ ourScore: score, theirScore: score }).parse(req.body);
    if ((body.ourScore === null) !== (body.theirScore === null)) throw ApiError.badRequest('result_needs_both_scores');

    const game = await prisma.event.findUnique({
      where: { id: req.params.id },
      select: { date: true, group: { select: { season: { select: { sportId: true } } } } },
    });
    if (!game) throw ApiError.notFound('event_not_found');
    // A result belongs to a game that has started: today's or earlier.
    if (body.ourScore !== null && game.date.getTime() > new Date(new Date().setHours(23, 59, 59, 999)).getTime()) {
      throw ApiError.badRequest('result_before_game');
    }
    if (body.ourScore !== null && body.ourScore === body.theirScore && NO_DRAWS.has(game.group.season.sportId ?? '')) {
      throw ApiError.badRequest('no_draws_in_sport');
    }

    const event = await prisma.event.update({
      where: { id: req.params.id },
      data: { ourScore: body.ourScore, theirScore: body.theirScore },
      select: { id: true, ourScore: true, theirScore: true },
    });
    res.json(serialize(event));
  })
);

adminEventsRouter.delete(
  '/events/:id',
  asyncHandler(async (req, res) => {
    await prisma.event.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);

/// Re-sends the WhatsApp for an existing event, e.g. after fixing a typo.
adminEventsRouter.post(
  '/events/:id/notify',
  asyncHandler(async (req, res) => {
  // ?force=true re-sends something already sent, for the case where the first
  // attempt genuinely failed. Without it a second press is refused.
    const { force } = z.object({ force: queryBoolean }).parse(req.query);
    const result = await notifyEvent(req.params.id, { force });
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/events/:id/ride-list — the whole team, split by their answer
// ---------------------------------------------------------------------------
// PUT /api/admin/events/:id/ride/:childId — change one child's answer (null clears it)
adminEventsRouter.put(
  '/events/:id/ride/:childId',
  asyncHandler(async (req, res) => {
    const { choice } = z.object({ choice: z.enum(['RIDE', 'SELF']).nullable() }).parse(req.body);
    if (!(await prisma.event.findUnique({ where: { id: req.params.id }, select: { id: true } }))) throw ApiError.notFound('event_not_found');
    res.json(serialize(await setRideChoice(req.params.id, req.params.childId, choice)));
  })
);

adminEventsRouter.get(
  '/events/:id/ride-list',
  asyncHandler(async (req, res) => {
    // Through the scoped client first, so a sport admin cannot read another sport's game.
    if (!(await prisma.event.findUnique({ where: { id: req.params.id }, select: { id: true } }))) throw ApiError.notFound('event_not_found');
    res.json(serialize(await rideList(req.params.id)));
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/events/:id/rides — who needs the ride, who is coming alone
// ---------------------------------------------------------------------------
adminEventsRouter.get(
  '/events/:id/rides',
  asyncHandler(async (req, res) => {
    const event = await prisma.event.findUnique({ where: { id: req.params.id } });
    if (!event) throw ApiError.notFound('event_not_found');

    const rides = await prisma.rideSignup.findMany({
      where: { eventId: req.params.id },
      orderBy: { createdAt: 'asc' },
      include: {
        child: { select: { id: true, firstName: true, lastName: true, parent: { select: { fullName: true, phone: true } } } },
      },
    });

    res.json(serialize(rides));
  })
);
