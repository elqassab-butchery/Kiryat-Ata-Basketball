import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { ON_THE_TEAM } from './enrolment';

/**
 * Homework (שיעורי בית).
 *
 * A coach or admin gives a team something to practise at home; each child's
 * family — or the player on their own login — ticks it off. Everything here
 * goes through the sport-scoped client, so Homework and HomeworkCompletion are
 * narrowed to the request's sport like every other team-owned table.
 *
 * The staff side is one router built twice: the admin mounts it over every
 * team, the coach area over the coach's own teams only.
 */

/// On a team this season — the families who get to see a team's homework.
export const ON_THE_TEAM_NOW: Prisma.EnrollmentWhereInput = { ...ON_THE_TEAM, season: { isActive: true } };

const GROUP_BRIEF = { id: true, nameAr: true, nameHe: true, color: true } as const;

const dateish = z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

/// Only web links. The link is rendered as an href on families' screens, so a
/// javascript: or data: URL must never get in.
const webUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((value) => /^https?:\/\//i.test(value), { message: 'expected an http(s) link' });

const homeworkInput = z.object({
  groupId: z.string().min(1),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).nullable().optional(),
  dueDate: dateish.nullable().optional(),
  linkUrl: webUrl.nullable().optional(),
});

type StaffRequest = Request & { user?: { id: string; role: string } };

export interface StaffHomeworkAccess {
  /// The teams this caller manages — every team for an admin.
  groupsWhere: (req: StaffRequest) => Prisma.GroupWhereInput;
  /// Throws unless the caller may manage this team's homework.
  assertGroup: (req: StaffRequest, groupId: string) => Promise<void>;
}

async function loadHomework(id: string) {
  const homework = await prisma.homework.findUnique({ where: { id } });
  if (!homework) throw ApiError.notFound('homework_not_found');
  return homework;
}

async function assertGroupExists(groupId: string): Promise<void> {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { id: true } });
  if (!group) throw ApiError.notFound('group_not_found');
}

/**
 * GET/POST/PATCH/DELETE /homework, and GET /homework/:id/completions — who on
 * the team has done it.
 */
export function staffHomeworkRouter(access: StaffHomeworkAccess): Router {
  const router = Router();

  router.get(
    '/homework',
    asyncHandler(async (req, res) => {
      const query = z.object({ groupId: z.string().optional() }).parse(req.query);

      const items = await prisma.homework.findMany({
        where: {
          group: access.groupsWhere(req),
          ...(query.groupId ? { groupId: query.groupId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
        include: {
          group: { select: { ...GROUP_BRIEF, _count: { select: { enrollments: { where: ON_THE_TEAM_NOW } } } } },
          createdBy: { select: { id: true, fullName: true } },
          _count: { select: { completions: true } },
        },
      });

      res.json(
        serialize(
          items.map(({ group: { _count: teamCount, ...group }, _count, ...item }) => ({
            ...item,
            group,
            doneCount: _count.completions,
            teamSize: teamCount.enrollments,
          }))
        )
      );
    })
  );

  router.post(
    '/homework',
    asyncHandler(async (req, res) => {
      const body = homeworkInput.parse(req.body);
      await access.assertGroup(req, body.groupId);
      await assertGroupExists(body.groupId);

      const homework = await prisma.homework.create({
        data: {
          groupId: body.groupId,
          title: body.title,
          description: body.description || null,
          dueDate: body.dueDate ? new Date(body.dueDate) : null,
          linkUrl: body.linkUrl || null,
          createdById: (req as StaffRequest).user!.id,
        },
      });

      res.status(201).json(serialize(homework));
    })
  );

  router.patch(
    '/homework/:id',
    asyncHandler(async (req, res) => {
      const body = homeworkInput.partial().parse(req.body);
      const existing = await loadHomework(req.params.id);
      await access.assertGroup(req, existing.groupId);
      if (body.groupId && body.groupId !== existing.groupId) {
        await access.assertGroup(req, body.groupId);
        await assertGroupExists(body.groupId);
      }

      const homework = await prisma.homework.update({
        where: { id: existing.id },
        data: {
          groupId: body.groupId,
          title: body.title,
          description: body.description === undefined ? undefined : body.description || null,
          dueDate: body.dueDate === undefined ? undefined : body.dueDate ? new Date(body.dueDate) : null,
          linkUrl: body.linkUrl === undefined ? undefined : body.linkUrl || null,
        },
      });

      res.json(serialize(homework));
    })
  );

  router.delete(
    '/homework/:id',
    asyncHandler(async (req, res) => {
      const existing = await loadHomework(req.params.id);
      await access.assertGroup(req, existing.groupId);
      await prisma.homework.delete({ where: { id: existing.id } });
      res.json({ ok: true });
    })
  );

  router.get(
    '/homework/:id/completions',
    asyncHandler(async (req, res) => {
      const homework = await loadHomework(req.params.id);
      await access.assertGroup(req, homework.groupId);

      const [enrollments, completions] = await Promise.all([
        prisma.enrollment.findMany({
          where: { groupId: homework.groupId, ...ON_THE_TEAM_NOW },
          select: { child: { select: { id: true, firstName: true, lastName: true } } },
        }),
        prisma.homeworkCompletion.findMany({
          where: { homeworkId: homework.id },
          select: { childId: true, doneAt: true, child: { select: { id: true, firstName: true, lastName: true } } },
        }),
      ]);

      const doneAt = new Map(completions.map((c) => [c.childId, c.doneAt]));
      const players = new Map(enrollments.map((e) => [e.child.id, e.child]));
      // A child who ticked it and has since left the team still shows, so the
      // count above the list and the list agree.
      for (const c of completions) if (!players.has(c.childId)) players.set(c.childId, c.child);

      const roster = [...players.values()]
        .map((child) => ({ ...child, done: doneAt.has(child.id), doneAt: doneAt.get(child.id) ?? null }))
        .sort((a, b) => Number(b.done) - Number(a.done) || a.firstName.localeCompare(b.firstName, 'he'));

      res.json(serialize({ homework, roster }));
    })
  );

  return router;
}

/**
 * The homework a set of children should see: everything set for the teams
 * they are on this season, each with those children's own ticks.
 */
export async function homeworkForChildren(childWhere: Prisma.ChildWhereInput) {
  const enrollments = await prisma.enrollment.findMany({
    where: { ...ON_THE_TEAM_NOW, child: { ...childWhere, deletedAt: null, isActive: true } },
    select: { groupId: true, child: { select: { id: true, firstName: true, lastName: true } } },
  });
  if (enrollments.length === 0) return [];

  const childrenByGroup = new Map<string, { id: string; firstName: string; lastName: string }[]>();
  for (const e of enrollments) {
    const list = childrenByGroup.get(e.groupId) ?? [];
    if (!list.some((c) => c.id === e.child.id)) list.push(e.child);
    childrenByGroup.set(e.groupId, list);
  }
  const childIds = [...new Set(enrollments.map((e) => e.child.id))];

  const items = await prisma.homework.findMany({
    where: { groupId: { in: [...childrenByGroup.keys()] } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: {
      group: { select: GROUP_BRIEF },
      // Only these children's ticks — what the rest of the team did is not
      // this family's business.
      completions: { where: { childId: { in: childIds } }, select: { childId: true, doneAt: true } },
    },
  });

  return items.map(({ completions, createdById: _author, ...item }) => {
    const done = new Map(completions.map((c) => [c.childId, c.doneAt]));
    return {
      ...item,
      children: (childrenByGroup.get(item.groupId) ?? []).map((child) => ({
        ...child,
        done: done.has(child.id),
        doneAt: done.get(child.id) ?? null,
      })),
    };
  });
}

/// Ticks (or unticks) one homework for one child, who must be on its team.
export async function setHomeworkDone(homeworkId: string, childId: string, done: boolean) {
  const homework = await loadHomework(homeworkId);

  const onTeam = await prisma.enrollment.findFirst({
    where: { childId, groupId: homework.groupId, ...ON_THE_TEAM_NOW },
    select: { id: true },
  });
  if (!onTeam) throw ApiError.forbidden('child_not_in_group');

  if (done) {
    const row = await prisma.homeworkCompletion.upsert({
      where: { homeworkId_childId: { homeworkId, childId } },
      create: { homeworkId, childId },
      update: {},
    });
    return { done: true, doneAt: row.doneAt };
  }

  await prisma.homeworkCompletion.deleteMany({ where: { homeworkId, childId } });
  return { done: false, doneAt: null };
}

export const doneInput = z.object({ done: z.boolean() });
