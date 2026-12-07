import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, rawPrisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { ON_THE_TEAM_NOW } from './homework';

/**
 * Physical measurements (מדדים גופניים).
 *
 * The club measures its players every few months — height, weight, body fat,
 * broad and vertical jump, a court sprint — and charts each metric over time.
 * Staff record and read them for their teams; a family reads its own
 * children's, and a player their own, and nobody else's.
 *
 * FitnessTest hangs off Child, which is shared across sports, so it is not in
 * the sport-scoped list in prisma.ts. Who may see a child is decided here,
 * through the teams the caller manages.
 *
 * The staff side is one router built twice, like homework: the admin mounts
 * it over every team, the coach area over the coach's own teams.
 */

/// The metrics, in the order they are shown. Shared with the client's labels.
export const METRICS = ['heightCm', 'weightKg', 'bodyFatPct', 'broadJumpCm', 'verticalJumpCm', 'sprintSec'] as const;
export type Metric = (typeof METRICS)[number];

/// How long between tests before a player counts as due again.
export const RETEST_DAYS = 90;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected yyyy-MM-dd');

/// A plausible range per metric — the guard against a typo (175 kg, 1.75 cm)
/// ending up on a child's chart for good.
const metricInput = {
  heightCm: z.number().min(80).max(230).nullable().optional(),
  weightKg: z.number().min(12).max(160).nullable().optional(),
  bodyFatPct: z.number().min(2).max(60).nullable().optional(),
  broadJumpCm: z.number().min(30).max(350).nullable().optional(),
  verticalJumpCm: z.number().min(5).max(120).nullable().optional(),
  sprintSec: z.number().min(2).max(20).nullable().optional(),
};

const testInput = z.object({
  measuredAt: day,
  ...metricInput,
  notes: z.string().trim().max(500).nullable().optional(),
});

const batchInput = z.object({
  groupId: z.string().min(1),
  measuredAt: day,
  rows: z
    .array(z.object({ childId: z.string().min(1), ...metricInput, notes: z.string().trim().max(500).nullable().optional() }))
    .min(1)
    .max(60),
});

const TEST_FIELDS = {
  id: true,
  childId: true,
  measuredAt: true,
  heightCm: true,
  weightKg: true,
  bodyFatPct: true,
  broadJumpCm: true,
  verticalJumpCm: true,
  sprintSec: true,
  notes: true,
} as const;

const CHILD_BRIEF = { id: true, firstName: true, lastName: true, birthDate: true, gender: true, photoUrl: true } as const;

/// A test row carries at least one number, or it is not worth a row.
function hasAnyMetric(row: Partial<Record<Metric, number | null | undefined>>): boolean {
  return METRICS.some((m) => typeof row[m] === 'number');
}

function metricData(row: Partial<Record<Metric, number | null | undefined>>) {
  const out: Partial<Record<Metric, number | null>> = {};
  for (const m of METRICS) if (row[m] !== undefined) out[m] = row[m] ?? null;
  return out;
}

/// yyyy-MM-dd as a UTC midnight, which is what a @db.Date column stores.
function asDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/// Every child's tests, oldest first — the order the charts draw in.
async function testsFor(childIds: string[]) {
  if (childIds.length === 0) return new Map<string, unknown[]>();
  const tests = await rawPrisma.fitnessTest.findMany({
    where: { childId: { in: childIds } },
    orderBy: { measuredAt: 'asc' },
    select: TEST_FIELDS,
  });
  const byChild = new Map<string, unknown[]>();
  for (const test of tests) {
    const list = byChild.get(test.childId) ?? [];
    list.push(test);
    byChild.set(test.childId, list);
  }
  return byChild;
}

/**
 * The family / player view: each child with their whole history.
 * `where` must already be narrowed to children the caller owns.
 */
export async function fitnessForChildren(where: Prisma.ChildWhereInput) {
  const children = await rawPrisma.child.findMany({
    where: { ...where, deletedAt: null },
    orderBy: { birthDate: 'asc' },
    select: CHILD_BRIEF,
  });
  const byChild = await testsFor(children.map((c) => c.id));
  return children.map((child) => ({ child, tests: byChild.get(child.id) ?? [] }));
}

type StaffRequest = Request & { user?: { id: string; role: string } };

export interface StaffFitnessAccess {
  /// The teams this caller manages — every team for an admin.
  groupsWhere: (req: StaffRequest) => Prisma.GroupWhereInput;
}

/**
 * GET /fitness/team/:groupId, GET /fitness/child/:childId,
 * POST /fitness/batch, PATCH /fitness/:id, DELETE /fitness/:id.
 */
export function staffFitnessRouter(access: StaffFitnessAccess): Router {
  const router = Router();

  /// The team, if this caller manages it.
  async function ownTeam(req: StaffRequest, groupId: string) {
    const group = await prisma.group.findFirst({
      where: { AND: [{ id: groupId }, access.groupsWhere(req)] },
      select: { id: true, nameHe: true, nameAr: true, color: true },
    });
    if (!group) throw ApiError.forbidden('not_your_team');
    return group;
  }

  /// Throws unless the child plays this season on a team the caller manages.
  async function assertChild(req: StaffRequest, childId: string): Promise<void> {
    const onTeam = await prisma.enrollment.findFirst({
      where: { ...ON_THE_TEAM_NOW, childId, group: access.groupsWhere(req) },
      select: { id: true },
    });
    if (!onTeam) throw ApiError.forbidden('not_your_player');
  }

  async function loadTest(req: StaffRequest, id: string) {
    const test = await rawPrisma.fitnessTest.findUnique({ where: { id }, select: { id: true, childId: true } });
    if (!test) throw ApiError.notFound('fitness_test_not_found');
    await assertChild(req, test.childId);
    return test;
  }

  // The team's roster this season, each player with their whole history.
  router.get(
    '/fitness/team/:groupId',
    asyncHandler(async (req, res) => {
      const group = await ownTeam(req, req.params.groupId);
      const enrollments = await prisma.enrollment.findMany({
        where: { ...ON_THE_TEAM_NOW, groupId: group.id },
        select: { child: { select: CHILD_BRIEF } },
      });
      const children = enrollments
        .map((e) => e.child)
        .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'he'));
      const byChild = await testsFor(children.map((c) => c.id));

      res.json(
        serialize({
          group,
          retestDays: RETEST_DAYS,
          players: children.map((child) => ({ child, tests: byChild.get(child.id) ?? [] })),
        })
      );
    })
  );

  router.get(
    '/fitness/child/:childId',
    asyncHandler(async (req, res) => {
      await assertChild(req, req.params.childId);
      const [entry] = await fitnessForChildren({ id: req.params.childId });
      if (!entry) throw ApiError.notFound('child_not_found');
      res.json(serialize(entry));
    })
  );

  /*
   * A testing day: one row per player, all on one date. A player who already
   * has a test that day has it updated rather than duplicated, so saving the
   * same sheet twice is harmless.
   */
  router.post(
    '/fitness/batch',
    asyncHandler(async (req, res) => {
      const body = batchInput.parse(req.body);
      const group = await ownTeam(req, body.groupId);
      const measuredAt = asDay(body.measuredAt);
      if (measuredAt.getTime() > Date.now() + 86_400_000) throw ApiError.badRequest('fitness_date_in_future');

      const roster = await prisma.enrollment.findMany({
        where: { ...ON_THE_TEAM_NOW, groupId: group.id },
        select: { childId: true },
      });
      const onTeam = new Set(roster.map((e) => e.childId));

      const rows = body.rows.filter(hasAnyMetric);
      for (const row of rows) if (!onTeam.has(row.childId)) throw ApiError.forbidden('not_your_player');

      const recordedById = (req as StaffRequest).user!.id;
      await rawPrisma.$transaction(
        rows.map((row) => {
          const data = { ...metricData(row), notes: row.notes || null };
          return rawPrisma.fitnessTest.upsert({
            where: { childId_measuredAt: { childId: row.childId, measuredAt } },
            create: { childId: row.childId, measuredAt, recordedById, ...data },
            update: { recordedById, ...data },
          });
        })
      );

      res.status(201).json({ saved: rows.length });
    })
  );

  router.patch(
    '/fitness/:id',
    asyncHandler(async (req, res) => {
      const body = testInput.partial().parse(req.body);
      const test = await loadTest(req, req.params.id);
      const updated = await rawPrisma.fitnessTest.update({
        where: { id: test.id },
        data: {
          ...metricData(body),
          ...(body.measuredAt ? { measuredAt: asDay(body.measuredAt) } : {}),
          ...(body.notes !== undefined ? { notes: body.notes || null } : {}),
        },
        select: TEST_FIELDS,
      });
      res.json(serialize(updated));
    })
  );

  router.delete(
    '/fitness/:id',
    asyncHandler(async (req, res) => {
      const test = await loadTest(req, req.params.id);
      await rawPrisma.fitnessTest.delete({ where: { id: test.id } });
      res.json({ ok: true });
    })
  );

  return router;
}
