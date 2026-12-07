import { Router } from 'express';
import { z } from 'zod';
import { prisma, rawPrisma } from '../prisma';
import { Gender, Grade } from '@prisma/client';
import { normalizeMobile } from '../lib/phone';
import { ON_THE_TEAM } from '../services/enrolment';
import { assertGroupHasCapacity } from '../services/season';
import { createSubscriptionForChild } from '../services/subscriptions';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { ageFrom } from '../lib/age';
import { requireAuth, requireCoach } from '../middleware/auth';
import { getUpcomingPractices, startingFrom } from '../services/schedule';
import { getAttendanceHistory, getAttendanceSession, saveAttendanceSession } from '../services/attendance';
import { getBirthdaysToday } from '../services/birthdays';
import { getAttendanceSummary, parseAttendanceDate } from '../services/attendance';
import { getActiveSeason } from '../services/season';
import { staffHomeworkRouter } from '../services/homework';
import { staffFitnessRouter } from '../services/fitness';
import { rideList, setRideChoice } from '../services/rides';
import { currentMonth, MONTH_RE, paidByMonth, payrollFor } from '../services/payroll';

const dateish = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected yyyy-MM-dd');

/// An admin sees everything; a coach only their own assigned teams.
async function assertOwnsGroup(req: { user?: { id: string; role: string } }, groupId: string): Promise<void> {
  if (req.user!.role === 'ADMIN') return;

  const owns = await prisma.group.findFirst({ where: { id: groupId, coaches: { some: { id: req.user!.id } } } });
  if (!owns) throw ApiError.forbidden('not_your_team');
}

/**
 * Which teams count as "mine" in the /coach area.
 *
 * A coach gets the teams they are actually assigned to. An admin is treated as
 * a co-coach of the whole club: they run practices and take attendance for any
 * team when the regular coach is away, so "my teams" is every team — without
 * anyone having to add them to each group's coach list by hand.
 */
function myGroupsWhere(user: { id: string; role: string }): { coaches?: { some: { id: string } } } {
  return user.role === 'ADMIN' ? {} : { coaches: { some: { id: user.id } } };
}

/// The ids behind myGroupsWhere — every team an admin can coach, or a coach's own.
async function myGroupIds(user: { id: string; role: string }): Promise<string[]> {
  const groups = await prisma.group.findMany({ where: myGroupsWhere(user), select: { id: true } });
  return groups.map((g) => g.id);
}

/**
 * A coach's view of their own teams: roster, upcoming practices and upcoming
 * games (including the full ride list, since a coach needs the headcount to
 * organise the trip — unlike a parent, who only sees their own), plus taking
 * attendance.
 *
 * An admin reaches the same area as a co-coach of every team, so they can mark
 * a session for any group without being assigned to it.
 */
export const coachRouter = Router();
coachRouter.use(requireAuth, requireCoach);

// Homework (/api/coach/homework…) — a coach sets it for their own teams only.
coachRouter.use(staffHomeworkRouter({ groupsWhere: (req) => myGroupsWhere(req.user!), assertGroup: assertOwnsGroup }));
// Physical measurements (/api/coach/fitness…) — for the coach's own teams only.
coachRouter.use(staffFitnessRouter({ groupsWhere: (req) => myGroupsWhere(req.user!) }));

// GET /api/coach/events/:id/ride-list — the ride for one of the coach's own games
coachRouter.get(
  '/events/:id/ride-list',
  asyncHandler(async (req, res) => {
    const event = await prisma.event.findUnique({ where: { id: req.params.id }, select: { groupId: true } });
    if (!event) throw ApiError.notFound('event_not_found');
    await assertOwnsGroup(req, event.groupId);
    res.json(serialize(await rideList(req.params.id)));
  })
);

// PUT /api/coach/events/:id/ride/:childId — the coach changes an answer on their own team
coachRouter.put(
  '/events/:id/ride/:childId',
  asyncHandler(async (req, res) => {
    const { choice } = z.object({ choice: z.enum(['RIDE', 'SELF']).nullable() }).parse(req.body);
    const event = await prisma.event.findUnique({ where: { id: req.params.id }, select: { groupId: true } });
    if (!event) throw ApiError.notFound('event_not_found');
    await assertOwnsGroup(req, event.groupId);
    res.json(serialize(await setRideChoice(req.params.id, req.params.childId, choice)));
  })
);

// ---------------------------------------------------------------------------
// The coach's roster: add a player, edit a player's details
// ---------------------------------------------------------------------------
const playerDetails = z.object({
  firstName: z.string().trim().min(1).max(60),
  lastName: z.string().trim().min(1).max(60),
  gender: z.nativeEnum(Gender),
  grade: z.nativeEnum(Grade),
  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  medicalNotes: z.string().trim().max(500).nullable().optional(),
});

// POST /api/coach/teams/:groupId/players — a new player on the coach's team, with their parent
coachRouter.post(
  '/teams/:groupId/players',
  asyncHandler(async (req, res) => {
    const body = playerDetails
      .extend({
        parentName: z.string().trim().min(2).max(120),
        parentPhone: z.string().trim().min(9).max(20),
        parentEmail: z.string().trim().email().max(200).nullable().optional().or(z.literal('')),
      })
      .parse(req.body);

    await assertOwnsGroup(req, req.params.groupId);
    const group = await prisma.group.findUnique({ where: { id: req.params.groupId }, select: { id: true, seasonId: true, season: { select: { sportId: true } } } });
    if (!group) throw ApiError.notFound('group_not_found');
    await assertGroupHasCapacity(group.id);

    const phone = normalizeMobile(body.parentPhone);
    const existing = await rawPrisma.user.findFirst({ where: { OR: [{ phone }, { secondaryPhone: phone }], deletedAt: null } });
    if (existing && existing.role !== 'PARENT') throw ApiError.conflict('phone_belongs_to_staff');

    // The family: the one already on this number, or a new one — approved,
    // since the club's own coach is vouching for them.
    const parent =
      existing ??
      (await rawPrisma.user.create({
        data: {
          phone,
          fullName: body.parentName,
          email: body.parentEmail || null,
          role: 'PARENT',
          sportId: group.season.sportId,
          approval: 'APPROVED',
          approvedAt: new Date(),
          locale: 'he',
        },
      }));

    const child = await rawPrisma.child.create({
      data: {
        parentId: parent.id,
        firstName: body.firstName,
        lastName: body.lastName,
        gender: body.gender,
        grade: body.grade,
        birthDate: body.birthDate ? new Date(body.birthDate) : null,
        medicalNotes: body.medicalNotes || null,
      },
    });

    // Placed on the team the way the office places a child: enrolled and
    // billed by the team's price plan, so the club's books see them at once.
    let billed = true;
    try {
      await createSubscriptionForChild({ childId: child.id, groupId: group.id, seasonId: group.seasonId, plan: 'INSTALLMENTS' });
    } catch (err) {
      // No price plan for the team yet: still on the team; the office bills later.
      if (!(err instanceof ApiError)) throw err;
      billed = false;
      await rawPrisma.enrollment.upsert({
        where: { childId_groupId_seasonId: { childId: child.id, groupId: group.id, seasonId: group.seasonId } },
        create: { childId: child.id, groupId: group.id, seasonId: group.seasonId, status: 'ACTIVE' },
        update: { status: 'ACTIVE', leftAt: null },
      });
    }

    res.status(201).json(serialize({ child, billed, parent: { id: parent.id, fullName: parent.fullName, phone: parent.phone }, newFamily: !existing }));
  })
);

// PATCH /api/coach/children/:childId — correct a player's details (own teams only)
coachRouter.patch(
  '/children/:childId',
  asyncHandler(async (req, res) => {
    const body = playerDetails.partial().parse(req.body);
    const onMyTeam = await prisma.enrollment.findFirst({
      where: { childId: req.params.childId, ...ON_THE_TEAM, group: myGroupsWhere(req.user!) },
      select: { id: true },
    });
    if (!onMyTeam) throw ApiError.forbidden('not_your_team');

    const child = await rawPrisma.child.update({
      where: { id: req.params.childId },
      data: {
        ...(body.firstName !== undefined ? { firstName: body.firstName } : {}),
        ...(body.lastName !== undefined ? { lastName: body.lastName } : {}),
        ...(body.gender !== undefined ? { gender: body.gender } : {}),
        ...(body.grade !== undefined ? { grade: body.grade } : {}),
        ...(body.birthDate !== undefined ? { birthDate: body.birthDate ? new Date(body.birthDate) : null } : {}),
        ...(body.medicalNotes !== undefined ? { medicalNotes: body.medicalNotes || null } : {}),
      },
    });
    res.json(serialize(child));
  })
);

// GET /api/coach/pay?month=yyyy-MM — the coach's own hours and pay, and what was paid lately
coachRouter.get(
  '/pay',
  asyncHandler(async (req, res) => {
    const month = z.string().regex(MONTH_RE).optional().parse(req.query.month) ?? currentMonth();
    const mine = (await payrollFor(month)).find((r) => r.id === req.user!.id) ?? null;
    const history = await paidMonthsOf(req.user!.id, month);
    res.json(
      serialize({
        month,
        row: mine && {
          weeklyHours: mine.weeklyHours,
          monthHours: mine.monthHours,
          payType: mine.payType,
          rate: mine.rate,
          amount: mine.amount,
          status: mine.status,
          paidAt: mine.paidAt,
          teams: mine.teams,
        },
        history,
      })
    );
  })
);

/// The coach's own pay for the last six months, paid or not.
async function paidMonthsOf(userId: string, month: string) {
  const months = (await paidByMonth(month, 6)).map((m) => m.month);
  const rows = await prisma.coachPayment.findMany({ where: { userId, month: { in: months } }, select: { month: true, amount: true, status: true, paidAt: true } });
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return months.map((m) => ({ month: m, amount: byMonth.get(m)?.amount ?? null, status: byMonth.get(m)?.status ?? null, paidAt: byMonth.get(m)?.paidAt ?? null }));
}

coachRouter.get(
  '/teams',
  asyncHandler(async (req, res) => {
    const query = z.object({ days: z.coerce.number().min(1).max(120).default(30) }).parse(req.query);

    const groups = await prisma.group.findMany({
      where: myGroupsWhere(req.user!),
      orderBy: { sortOrder: 'asc' },
      include: {
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] }, child: { isActive: true, deletedAt: null } },
          include: { child: { select: { id: true, firstName: true, lastName: true, grade: true, gender: true, medicalNotes: true, parent: { select: { fullName: true, phone: true } } } } },
        },
      },
    });

    const groupIds = groups.map((g) => g.id);

    const [practices, events] = await Promise.all([
      getUpcomingPractices(groupIds, new Date(), query.days),
      prisma.event.findMany({
        where: { groupId: { in: groupIds }, date: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } },
        orderBy: [{ date: 'asc' }, { time: 'asc' }],
        include: {
          group: { select: { id: true, nameAr: true, nameHe: true, color: true } },
          rides: {
            include: { child: { select: { id: true, firstName: true, lastName: true, parent: { select: { fullName: true, phone: true } } } } },
          },
        },
      }),
    ]);

    res.json(
      serialize({
        teams: groups.map((g) => ({
          id: g.id,
          nameAr: g.nameAr,
          nameHe: g.nameHe,
          color: g.color,
          leagueUrl: g.leagueUrl,
          roster: g.enrollments.map((e) => e.child),
        })),
        practices,
        events,
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/coach/schedule?groupId=&days=&back= — this team's practices, from
// `back` days ago through `days` ahead. Drives the attendance day-picker.
// ---------------------------------------------------------------------------
// `back` widens the window into the past, for the attendance record: a practice
// that was never marked leaves no attendance row, so the history built from
// those rows cannot show it. Without this a coach who forgot a session had
// nothing to open — the day existed only in the schedule.
coachRouter.get(
  '/schedule',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        groupId: z.string(),
        days: z.coerce.number().min(1).max(120).default(60),
        back: z.coerce.number().min(0).max(120).default(0),
      })
      .parse(req.query);
    await assertOwnsGroup(req, query.groupId);

    const practices = await getUpcomingPractices([query.groupId], startingFrom(query.back), query.days + query.back);
    res.json(serialize(practices));
  })
);

// ---------------------------------------------------------------------------
// GET /api/coach/children/:childId — one child's full record, opened from the
// roster.
//
// Scoped to the caller's own teams (every team, for an admin), so a coach can
// only open a child they actually train. What comes back is split by what the
// role is entitled to: the medical note and the family's phone numbers are the
// point of the screen for a coach, while the child's ID number and anything
// about money stay with the admin — money lives in the Finance tab and this
// must not become a way around that.
// ---------------------------------------------------------------------------
coachRouter.get(
  '/children/:childId',
  asyncHandler(async (req, res) => {
    const { childId } = z.object({ childId: z.string() }).parse(req.params);
    const isAdmin = req.user!.role === 'ADMIN';

    const child = await prisma.child.findFirst({
      where: {
        id: childId,
        deletedAt: null,
        // The team gate: on one of my teams, or any team when I am an admin.
        enrollments: { some: { status: { in: ['ACTIVE', 'PENDING'] }, group: myGroupsWhere(req.user!) } },
      },
      include: {
        parent: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            secondaryPhone: true,
            email: true,
            locale: true,
          },
        },
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          select: {
            id: true,
            status: true,
            joinedAt: true,
            group: { select: { id: true, nameAr: true, nameHe: true, color: true, coachName: true } },
          },
        },
        attendance: {
          orderBy: { date: 'desc' },
          select: {
            id: true,
            date: true,
            present: true,
            note: true,
            practiceSlot: { select: { group: { select: { nameAr: true, nameHe: true, color: true } } } },
          },
        },
      },
    });
    if (!child) throw ApiError.notFound('child_not_found');

    const season = await getActiveSeason();

    /*
     * The rest of the family, for the admin only.
     *
     * A sibling can be on a team this coach does not run, so including them
     * was the one place the coach screen reached past the coach's own teams —
     * a name, a year group and which team they train with, for a child who is
     * none of their business. A coach opens this screen about the player in
     * front of them, so that is all it now answers. The admin keeps the family
     * view, which is the point of the register.
     */
    const siblings = isAdmin
      ? await prisma.child.findMany({
          where: { parentId: child.parent.id, id: { not: childId }, deletedAt: null, isActive: true },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            grade: true,
            enrollments: {
              where: { status: { in: ['ACTIVE', 'PENDING'] } },
              select: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
            },
          },
        })
      : [];

    const present = child.attendance.filter((a) => a.present).length;
    const total = child.attendance.length;

    // Signed this season, since a consent is per season — an unsigned health
    // declaration is something the coach should be able to see at a glance.
    // Of the answers, staff see only whether photos are allowed — the parent's
    // ID number and contact details stay out of the coach's view.
    const consents = season
      ? (
          await prisma.consent.findMany({
            where: { childId: child.id, seasonId: season.id },
            select: { type: true, acceptedAt: true, signedName: true, answers: true },
          })
        ).map(({ answers, ...consent }) => ({
          ...consent,
          mediaConsent:
            answers && typeof answers === 'object' && 'mediaConsent' in answers
              ? Boolean((answers as { mediaConsent: unknown }).mediaConsent)
              : null,
        }))
      : [];

    // Admin only, and only for the active season.
    const subscription =
      isAdmin && season
        ? await prisma.subscription.findFirst({
            where: { childId: child.id, seasonId: season.id },
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              status: true,
              plan: true,
              totalAmount: true,
              currency: true,
              installments: {
                orderBy: { sequence: 'asc' },
                select: { id: true, sequence: true, dueDate: true, amount: true, paidAmount: true, status: true },
              },
            },
          })
        : null;

    res.json(
      serialize({
        child: {
          id: child.id,
          firstName: child.firstName,
          lastName: child.lastName,
          photoUrl: child.photoUrl,
          birthDate: child.birthDate,
          age: ageFrom(child.birthDate),
          gender: child.gender,
          grade: child.grade,
          medicalNotes: child.medicalNotes,
          registeredAt: child.createdAt,
          // An identifying number for a minor: the admin keeps the register,
          // a coach has no use for it.
          nationalId: isAdmin ? child.nationalId : null,
          teams: child.enrollments.map((e) => ({
            enrollmentId: e.id,
            status: e.status,
            joinedAt: e.joinedAt,
            ...e.group,
          })),
        },
        parent: {
          id: child.parent.id,
          fullName: child.parent.fullName,
          phone: child.parent.phone,
          secondaryPhone: child.parent.secondaryPhone,
          email: child.parent.email,
          locale: child.parent.locale,
          siblings: siblings.map((s) => ({
            id: s.id,
            firstName: s.firstName,
            lastName: s.lastName,
            grade: s.grade,
            teams: s.enrollments.map((e) => e.group),
          })),
        },
        attendance: {
          present,
          absent: total - present,
          total,
          rate: total > 0 ? Math.round((present / total) * 100) : null,
          // Newest first, and capped — the panel shows the run of recent
          // sessions, not the whole season.
          recent: child.attendance.slice(0, 12),
        },
        consents,
        /// null for a coach: not "no subscription", but "not yours to see".
        subscription,
        canSeeMoney: isAdmin,
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/coach/birthdays/today — only among the coach's own teams
// ---------------------------------------------------------------------------
coachRouter.get(
  '/birthdays/today',
  asyncHandler(async (req, res) => {
    const groupIds = await myGroupIds(req.user!);
    if (groupIds.length === 0) {
      res.json([]);
      return;
    }

    const result = await getBirthdaysToday({
      enrollments: { some: { groupId: { in: groupIds }, status: { in: ['ACTIVE', 'PENDING'] } } },
    });
    res.json(serialize(result));
  })
);

// ---------------------------------------------------------------------------
// GET /api/coach/attendance/session?groupId=&date= — one of the coach's own teams
// ---------------------------------------------------------------------------
coachRouter.get(
  '/attendance/session',
  asyncHandler(async (req, res) => {
    const query = z.object({ groupId: z.string(), date: dateish }).parse(req.query);
    await assertOwnsGroup(req, query.groupId);
    res.json(serialize(await getAttendanceSession(query.groupId, query.date)));
  })
);

// ---------------------------------------------------------------------------
// POST /api/coach/attendance/session — save the marks for one session
// ---------------------------------------------------------------------------
coachRouter.post(
  '/attendance/session',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        groupId: z.string(),
        practiceSlotId: z.string(),
        date: dateish,
        marks: z
          .array(z.object({ childId: z.string(), present: z.boolean(), note: z.string().max(300).optional() }))
          .max(200),
      })
      .parse(req.body);

    await assertOwnsGroup(req, body.groupId);
    await saveAttendanceSession(body.groupId, body.practiceSlotId, body.date, body.marks);
    res.json({ ok: true, saved: body.marks.length });
  })
);

// ---------------------------------------------------------------------------
// GET /api/coach/attendance/history?groupId=&limit= — read-only past sessions.
// No groupId means "across every team I coach".
// ---------------------------------------------------------------------------
coachRouter.get(
  '/attendance/history',
  asyncHandler(async (req, res) => {
    const query = z.object({ groupId: z.string().optional(), limit: z.coerce.number().min(1).max(500).default(200) }).parse(req.query);

    let groupIds: string[];
    if (query.groupId) {
      await assertOwnsGroup(req, query.groupId);
      groupIds = [query.groupId];
    } else {
      groupIds = await myGroupIds(req.user!);
    }

    res.json(serialize(await getAttendanceHistory(groupIds, query.limit)));
  })
);

// ---------------------------------------------------------------------------
// GET /api/coach/attendance/summary?groupId=&from=&to=
//
// Attendance rate per child, for one of the caller's own teams — or across all
// of them. Attendance now lives entirely in this area: an admin reaches every
// team here as a co-coach, so the club-wide picture is available without a
// second copy of the screen in the admin panel.
// ---------------------------------------------------------------------------
coachRouter.get(
  '/attendance/summary',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ groupId: z.string().optional(), from: dateish.optional(), to: dateish.optional() })
      .parse(req.query);

    let groupIds: string[];
    if (query.groupId) {
      await assertOwnsGroup(req, query.groupId);
      groupIds = [query.groupId];
    } else {
      groupIds = await myGroupIds(req.user!);
    }

    // Default to the last 90 days, which covers a term.
    const to = query.to ? parseAttendanceDate(query.to) : new Date();
    const from = query.from ? parseAttendanceDate(query.from) : new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);

    res.json(serialize(await getAttendanceSummary(groupIds, from, to)));
  })
);
