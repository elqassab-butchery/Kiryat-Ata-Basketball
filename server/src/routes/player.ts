import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { requireAuth, requireApproved, requirePlayer } from '../middleware/auth';
import { ageFrom } from '../lib/age';
import { getUpcomingPractices } from '../services/schedule';
import { playerChildId } from '../services/player-account';
import { doneInput, homeworkForChildren, setHomeworkDone } from '../services/homework';
import { fitnessForChildren } from '../services/fitness';

/**
 * A player's own view of the club.
 *
 * Deliberately a router of its own rather than a role bolted onto the parent
 * routes. Those are written around "the caller's children" and answer with a
 * family's money; this answers with one child's week. Keeping them apart
 * means a query added to the family side later cannot quietly start serving
 * players too.
 *
 * What a player sees: their teams, the practices and games coming up, their
 * own attendance, their teammates' names and photos, and their own player
 * card. What they never see: anything to do with payment, anybody's phone
 * number, and any medical note — including, for now, their own, which is
 * written by a parent for a coach.
 */
export const playerRouter = Router();
playerRouter.use(requireAuth, requireApproved, requirePlayer);

/// How far ahead the player's schedule looks. A season's worth would be a
/// wall of text on a phone; a fortnight is "when am I training".
const SCHEDULE_DAYS = 21;

// ---------------------------------------------------------------------------
// GET /api/player/me — everything the player area shows, in one request
// ---------------------------------------------------------------------------
playerRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const childId = await playerChildId(req.user!.id);

    const child = await prisma.child.findFirst({
      where: { id: childId, deletedAt: null },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        grade: true,
        gender: true,
        birthDate: true,
        photoUrl: true,
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          select: {
            status: true,
            group: { select: { id: true, nameAr: true, nameHe: true, color: true, coachName: true } },
          },
        },
      },
    });
    if (!child) throw ApiError.notFound('child_not_found');

    const groupIds = child.enrollments.map((e) => e.group.id);
    const today = new Date(new Date().setHours(0, 0, 0, 0));

    const [practices, events, attendance] = await Promise.all([
      groupIds.length > 0 ? getUpcomingPractices(groupIds, new Date(), SCHEDULE_DAYS) : [],
      groupIds.length === 0
        ? []
        : prisma.event.findMany({
            // All of the player's games: the past year's as well as what is
            // coming, so the games tab can show upcoming and played.
            where: { groupId: { in: groupIds }, date: { gte: new Date(today.getTime() - 365 * 24 * 60 * 60 * 1000) } },
            orderBy: [{ date: 'asc' }, { time: 'asc' }],
            // Never the ride list: it carries other families' names.
            select: {
              id: true,
              type: true,
              date: true,
              time: true,
              opponentAr: true,
              opponentHe: true,
              locationAr: true,
              locationHe: true,
              // The ride's time and place, and this player's own answer only.
              rideTime: true,
              rideLocationHe: true,
              ourScore: true,
              theirScore: true,
              rides: { where: { childId }, select: { choice: true } },
              group: { select: { id: true, nameAr: true, nameHe: true, color: true } },
            },
          }),
      prisma.attendance.findMany({
        where: { childId: child.id },
        orderBy: { date: 'desc' },
        select: { id: true, date: true, present: true },
      }),
    ]);

    const present = attendance.filter((a) => a.present).length;

    res.json(
      serialize({
        child: {
          id: child.id,
          firstName: child.firstName,
          lastName: child.lastName,
          grade: child.grade,
          gender: child.gender,
          birthDate: child.birthDate,
          // The card prints an age beside the date; worked out here so the
          // player's card says the same thing as the staff one.
          age: ageFrom(child.birthDate),
          photoUrl: child.photoUrl,
        },
        teams: child.enrollments.map((e) => ({ ...e.group, status: e.status })),
        practices,
        events,
        attendance: {
          present,
          absent: attendance.length - present,
          total: attendance.length,
          rate: attendance.length > 0 ? Math.round((present / attendance.length) * 100) : null,
          // The recent run, not the whole season — this is a glance, and the
          // full list would push everything else off a phone screen.
          recent: attendance.slice(0, 12),
        },
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/player/team/:groupId — who else is on the team
// ---------------------------------------------------------------------------
playerRouter.get(
  '/team/:groupId',
  asyncHandler(async (req, res) => {
    const { groupId } = z.object({ groupId: z.string() }).parse(req.params);
    const childId = await playerChildId(req.user!.id);

    // Their own team, or nothing. Without this a player could read any team's
    // roster by guessing an id.
    const mine = await prisma.enrollment.findFirst({
      where: { childId, groupId, status: { in: ['ACTIVE', 'PENDING'] } },
      select: { id: true },
    });
    if (!mine) throw ApiError.forbidden('not_your_team');

    const group = await prisma.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        nameAr: true,
        nameHe: true,
        color: true,
        coachName: true,
        leagueUrl: true,
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] }, child: { isActive: true, deletedAt: null } },
          // Names and faces only. No year group, no parent, no phone, no
          // medical note — a teammate list is not a contact list.
          select: { child: { select: { id: true, firstName: true, lastName: true, photoUrl: true } } },
        },
      },
    });
    if (!group) throw ApiError.notFound('group_not_found');

    res.json(
      serialize({
        id: group.id,
        nameAr: group.nameAr,
        nameHe: group.nameHe,
        color: group.color,
        coachName: group.coachName,
        leagueUrl: group.leagueUrl,
        roster: group.enrollments
          .map((e) => e.child)
          .sort((a, b) => a.firstName.localeCompare(b.firstName, 'he')),
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/player/homework — what the player's teams were given this season
// ---------------------------------------------------------------------------
playerRouter.get(
  '/homework',
  asyncHandler(async (req, res) => {
    const childId = await playerChildId(req.user!.id);
    res.json(serialize(await homeworkForChildren({ id: childId })));
  })
);

// ---------------------------------------------------------------------------
// GET /api/player/fitness — the player's own measurements, and only theirs
// ---------------------------------------------------------------------------
playerRouter.get(
  '/fitness',
  asyncHandler(async (req, res) => {
    const childId = await playerChildId(req.user!.id);
    const [entry] = await fitnessForChildren({ id: childId });
    res.json(serialize(entry ?? null));
  })
);

// ---------------------------------------------------------------------------
// PUT /api/player/homework/:id/done — { done } the player ticks their own
// ---------------------------------------------------------------------------
playerRouter.put(
  '/homework/:id/done',
  asyncHandler(async (req, res) => {
    const { done } = doneInput.parse(req.body);
    const childId = await playerChildId(req.user!.id);
    res.json(serialize(await setHomeworkDone(req.params.id, childId, done)));
  })
);
