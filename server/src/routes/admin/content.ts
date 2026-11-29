import { Router } from 'express';
import { z } from 'zod';
import { prisma, rawPrisma } from '../../prisma';
import { ON_THE_TEAM } from '../../services/enrolment';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { requireSportId } from '../../lib/sport-context';
import { isSuperAdmin } from '../../middleware/auth';

/// Seasons, age groups, price plans, practice times and site settings.
export const adminContentRouter = Router();

const GRADES = ['GAN_HOVA', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'] as const;
const dateish = z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));
const timeish = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:mm');

// ===========================================================================
// Seasons
// ===========================================================================

adminContentRouter.get(
  '/seasons',
  asyncHandler(async (_req, res) => {
    const seasons = await prisma.season.findMany({
      orderBy: { startDate: 'desc' },
      include: { _count: { select: { groups: true, enrollments: true, subscriptions: true } } },
    });
    res.json(serialize(seasons));
  })
);

const seasonInput = z.object({
  nameAr: z.string().trim().min(2).max(60),
  nameHe: z.string().trim().min(2).max(60),
  startDate: dateish,
  endDate: dateish,
  isActive: z.boolean().optional(),
  registrationOpen: z.boolean().optional(),
});

adminContentRouter.post(
  '/seasons',
  asyncHandler(async (req, res) => {
    const body = seasonInput.parse(req.body);

    const season = await prisma.$transaction(async (tx) => {
      // Only one season per sport may be active at a time. The update is
      // narrowed to the current sport by the scoped client.
      if (body.isActive) await tx.season.updateMany({ where: { isActive: true }, data: { isActive: false } });

      return tx.season.create({
        data: {
          sportId: requireSportId(),
          nameAr: body.nameAr,
          nameHe: body.nameHe,
          startDate: new Date(body.startDate),
          endDate: new Date(body.endDate),
          isActive: body.isActive ?? false,
          registrationOpen: body.registrationOpen ?? true,
        },
      });
    });

    res.status(201).json(serialize(season));
  })
);

adminContentRouter.patch(
  '/seasons/:id',
  asyncHandler(async (req, res) => {
    const body = seasonInput.partial().parse(req.body);

    const season = await prisma.$transaction(async (tx) => {
      if (body.isActive) {
        await tx.season.updateMany({ where: { isActive: true, id: { not: req.params.id } }, data: { isActive: false } });
      }

      return tx.season.update({
        where: { id: req.params.id },
        data: {
          ...body,
          startDate: body.startDate ? new Date(body.startDate) : undefined,
          endDate: body.endDate ? new Date(body.endDate) : undefined,
        },
      });
    });

    res.json(serialize(season));
  })
);

adminContentRouter.delete(
  '/seasons/:id',
  asyncHandler(async (req, res) => {
    const counts = await prisma.subscription.count({ where: { seasonId: req.params.id } });
    if (counts > 0) throw ApiError.conflict('season_has_subscriptions');

    await prisma.season.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);

// ===========================================================================
// Groups (קבוצות גיל)
// ===========================================================================

adminContentRouter.get(
  '/groups',
  asyncHandler(async (req, res) => {
    const query = z.object({ seasonId: z.string().optional() }).parse(req.query);

    const groups = await prisma.group.findMany({
      where: query.seasonId ? { seasonId: query.seasonId } : {},
      orderBy: [{ sortOrder: 'asc' }, { nameAr: 'asc' }],
      include: {
        practices: { orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
        pricePlan: true,
        season: { select: { id: true, nameAr: true, nameHe: true, isActive: true } },
        // The staff accounts that can take this team's register. Distinct from
        // coachName/coachPhone below, which are free text for the public page —
        // these are real logins.
        coaches: { select: { id: true, fullName: true, phone: true }, orderBy: { fullName: 'asc' } },
        _count: { select: { enrollments: { where: ON_THE_TEAM } } },
      },
    });

    res.json(
      serialize(
        groups.map((g) => ({ ...g, enrolledCount: g._count.enrollments, spotsLeft: Math.max(0, g.capacity - g._count.enrollments) }))
      )
    );
  })
);

const groupInput = z.object({
  seasonId: z.string(),
  nameAr: z.string().trim().min(2).max(80),
  nameHe: z.string().trim().min(2).max(80),
  descriptionAr: z.string().max(500).nullable().optional(),
  descriptionHe: z.string().max(500).nullable().optional(),
  grades: z.array(z.enum(GRADES)).min(1),
  gender: z.enum(['MALE', 'FEMALE', 'MIXED']),
  capacity: z.number().int().min(1).max(200),
  coachName: z.string().max(80).nullable().optional(),
  coachPhone: z.string().max(30).nullable().optional(),
  /// The team's page on the association's site. Only a web address: it is
  /// rendered as a link in families' screens.
  leagueUrl: z
    .string()
    .trim()
    .max(500)
    .url()
    .refine((value) => /^https?:\/\//i.test(value), 'http_only')
    .nullable()
    .optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
  pricePlanId: z.string().nullable().optional(),
  /// Staff accounts allowed to take this team's register. The team side of the
  /// same link the staff screen edits from the person's side.
  coachIds: z.array(z.string()).optional(),
});

/**
 * Refuses to hand a team to an account that is not staff.
 *
 * Nothing in the schema stops a parent being connected as a coach, and doing so
 * would quietly give that family the whole team's roster, medical notes and
 * contact numbers.
 */
async function assertAllStaff(ids: string[]): Promise<void> {
  if (ids.length === 0) return;

  const staff = await prisma.user.findMany({
    where: { id: { in: ids }, role: { in: ['COACH', 'ADMIN'] }, deletedAt: null },
    select: { id: true },
  });

  if (staff.length !== ids.length) throw ApiError.badRequest('coach_must_be_staff');
}

adminContentRouter.post(
  '/groups',
  asyncHandler(async (req, res) => {
    const { coachIds, ...body } = groupInput.parse(req.body);
    await assertAllStaff(coachIds ?? []);

    const group = await prisma.group.create({
      data: { ...body, ...(coachIds?.length ? { coaches: { connect: coachIds.map((id) => ({ id })) } } : {}) },
      include: { coaches: { select: { id: true, fullName: true, phone: true } } },
    });
    res.status(201).json(serialize(group));
  })
);

adminContentRouter.patch(
  '/groups/:id',
  asyncHandler(async (req, res) => {
    const { coachIds, ...body } = groupInput.partial().parse(req.body);
    if (coachIds) await assertAllStaff(coachIds);

    const group = await prisma.group.update({
      where: { id: req.params.id },
      data: {
        ...body,
        // Replaces the whole set — the UI always sends the complete list, the
        // same way the staff screen does from the other side.
        coaches: coachIds ? { set: coachIds.map((id) => ({ id })) } : undefined,
      },
      include: { coaches: { select: { id: true, fullName: true, phone: true } } },
    });
    res.json(serialize(group));
  })
);

adminContentRouter.delete(
  '/groups/:id',
  asyncHandler(async (req, res) => {
    // ON_THE_TEAM, not status alone: a child the club already removed keeps
    // their enrolment row, and counting it held this team open against a
    // delete that then reported success.
    const enrolled = await prisma.enrollment.count({
      where: { groupId: req.params.id, ...ON_THE_TEAM },
    });

    if (enrolled > 0) {
      // Children depend on it — deactivate rather than destroy their history.
      //
      // `enrolled` goes back with the answer because the caller asked to
      // delete and did not get that. Reporting a bare ok left the admin
      // screen free to say "deleted" about a team that is still there, which
      // is exactly what it said.
      const group = await prisma.group.update({ where: { id: req.params.id }, data: { isActive: false } });
      res.json({ ok: true, deactivated: true, enrolled, group: serialize(group) });
      return;
    }

    await prisma.group.delete({ where: { id: req.params.id } });
    res.json({ ok: true, deactivated: false, enrolled: 0 });
  })
);

// ===========================================================================
// Practice slots (ימי ושעות אימון)
// ===========================================================================

const practiceInput = z.object({
  groupId: z.string(),
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: timeish,
  endTime: timeish,
  locationAr: z.string().trim().min(1).max(120),
  locationHe: z.string().trim().min(1).max(120),
  isActive: z.boolean().optional(),
});

/// A practice held somewhere new adds that place to the sport's halls, so the
/// list the admin picks from never falls behind what is actually used.
async function rememberHall(groupId: string, location: string): Promise<void> {
  const nameHe = location.replace(/\s+/g, ' ').trim();
  if (!nameHe) return;
  const group = await rawPrisma.group.findUnique({ where: { id: groupId }, select: { season: { select: { sportId: true } } } });
  if (!group) return;
  const sportId = group.season.sportId;
  await rawPrisma.hall.upsert({ where: { sportId_nameHe: { sportId, nameHe } }, create: { sportId, nameHe }, update: {} });
}

adminContentRouter.post(
  '/practices',
  asyncHandler(async (req, res) => {
    const body = practiceInput.parse(req.body);
    if (body.endTime <= body.startTime) throw ApiError.badRequest('end_before_start');

    const practice = await prisma.practiceSlot.create({ data: body });
    await rememberHall(practice.groupId, practice.locationHe);
    res.status(201).json(serialize(practice));
  })
);

adminContentRouter.patch(
  '/practices/:id',
  asyncHandler(async (req, res) => {
    const body = practiceInput.partial().parse(req.body);

    if (body.startTime && body.endTime && body.endTime <= body.startTime) {
      throw ApiError.badRequest('end_before_start');
    }

    const practice = await prisma.practiceSlot.update({ where: { id: req.params.id }, data: body });
    await rememberHall(practice.groupId, practice.locationHe);
    res.json(serialize(practice));
  })
);

adminContentRouter.delete(
  '/practices/:id',
  asyncHandler(async (req, res) => {
    await prisma.practiceSlot.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);

// ===========================================================================
// Price plans (מחירים)
// ===========================================================================

adminContentRouter.get(
  '/price-plans',
  asyncHandler(async (req, res) => {
    const query = z.object({ seasonId: z.string().optional() }).parse(req.query);

    const plans = await prisma.pricePlan.findMany({
      where: query.seasonId ? { seasonId: query.seasonId } : {},
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { groups: true, subscriptions: true } } },
    });

    res.json(serialize(plans));
  })
);

const pricePlanInput = z.object({
  seasonId: z.string(),
  nameAr: z.string().trim().min(2).max(80),
  nameHe: z.string().trim().min(2).max(80),
  annualAmount: z.number().min(0).max(100000),
  currency: z.string().length(3).optional(),
  allowInstallments: z.boolean().optional(),
  installmentCount: z.number().int().min(1).max(12).optional(),
  installmentIntervalMonths: z.number().int().min(1).max(12).optional(),
  installmentSurcharge: z.number().min(0).max(10000).optional(),
  siblingDiscountPercent: z.number().int().min(0).max(100).optional(),
  siblingDiscountAmount: z.number().min(0).max(100000).optional(),
  registrationFee: z.number().min(0).max(10000).optional(),
  isActive: z.boolean().optional(),
});

adminContentRouter.post(
  '/price-plans',
  asyncHandler(async (req, res) => {
    const body = pricePlanInput.parse(req.body);
    const plan = await prisma.pricePlan.create({ data: body });
    res.status(201).json(serialize(plan));
  })
);

adminContentRouter.patch(
  '/price-plans/:id',
  asyncHandler(async (req, res) => {
    const body = pricePlanInput.partial().parse(req.body);
    // Note: existing subscriptions keep their snapshot amounts on purpose.
    const plan = await prisma.pricePlan.update({ where: { id: req.params.id }, data: body });
    res.json(serialize(plan));
  })
);

adminContentRouter.delete(
  '/price-plans/:id',
  asyncHandler(async (req, res) => {
    const used = await prisma.subscription.count({ where: { pricePlanId: req.params.id } });
    if (used > 0) {
      const plan = await prisma.pricePlan.update({ where: { id: req.params.id }, data: { isActive: false } });
      res.json({ ok: true, deactivated: true, plan: serialize(plan) });
      return;
    }

    await prisma.pricePlan.delete({ where: { id: req.params.id } });
    res.json({ ok: true, deactivated: false });
  })
);

// ===========================================================================
// Site settings — free-form JSON content the admin edits
// ===========================================================================

adminContentRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    const settings = await prisma.siteSetting.findMany({ orderBy: { key: 'asc' } });
    const map: Record<string, unknown> = {};
    for (const setting of settings) map[setting.key] = setting.value;
    res.json(map);
  })
);

adminContentRouter.put(
  '/settings',
  asyncHandler(async (req, res) => {
    // Site text is the whole club's, not one sport's: only the super admin edits it.
    if (!isSuperAdmin(req.user)) throw ApiError.forbidden('super_admin_only');
    const body = z.record(z.unknown()).parse(req.body);

    await prisma.$transaction(
      Object.entries(body).map(([key, value]) =>
        prisma.siteSetting.upsert({
          where: { key },
          create: { key, value: value as object },
          update: { value: value as object },
        })
      )
    );

    const settings = await prisma.siteSetting.findMany();
    const map: Record<string, unknown> = {};
    for (const setting of settings) map[setting.key] = setting.value;
    res.json(map);
  })
);
