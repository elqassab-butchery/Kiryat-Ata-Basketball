import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { isEmailList, joinEmails } from '../../lib/emails';
import { revokeAllUserTokens } from '../../lib/tokens';
import { prisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { isPlaceholderPhone, normalizePhone } from '../../lib/phone';
import { assertGroupHasCapacity, requireActiveSeason } from '../../services/season';
import { createSubscriptionForChild } from '../../services/subscriptions';
import { setPlayerPhone } from '../../services/player-account';
import { isSuperAdmin } from '../../middleware/auth';
import type { Request } from 'express';

/// Parents, children, staff and their placement in groups.
/**
 * A typed name matches when every word is in the first or last name, in any
 * order — "נועה כהן", "כהן נועה" and "נועה" all find the same child.
 * Matching the whole string against each column found nothing as soon as
 * anyone typed a full name.
 */
function childNameMatch(search: string): Prisma.ChildWhereInput {
  const words = search.trim().split(/\s+/).filter(Boolean).slice(0, 4);
  return {
    AND: words.map((word) => ({
      OR: [
        { firstName: { contains: word, mode: 'insensitive' as const } },
        { lastName: { contains: word, mode: 'insensitive' as const } },
      ],
    })),
  };
}

/**
 * Part of a phone number, typed the local way ("0523", "052-30"), against the
 * stored +972 form. The trunk 0 is dropped so the digits line up; three digits
 * is the least that means anything.
 */
function phonePartMatch(search: string): Prisma.UserWhereInput[] {
  const digits = search.replace(/\D/g, '');
  if (digits.length < 3 || digits.length !== search.replace(/[\s\-+().]/g, '').length) return [];
  const local = digits.startsWith('0') ? digits.slice(1) : digits;
  return [{ phone: { contains: local } }, { secondaryPhone: { contains: local } }];
}

export const adminPeopleRouter = Router();

const GRADES = ['GAN_HOVA', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'] as const;
const ROLES = ['PARENT', 'COACH', 'ADMIN'] as const;
/// Israeli mobile, local format: "05" + 8 digits. Admin-entered numbers are
/// constrained tightly since, unlike self-service login, there is no OTP round
/// trip to catch a typo.
const localPhone = z.string().regex(/^05\d{8}$/, 'invalid_phone');

// ===========================================================================
// Parents
// ===========================================================================

/**
 * Which rows a list should show, by deletion state.
 *
 * Removing a family cannot mean erasing it: their payments are the club's
 * financial record. So a delete stamps `deletedAt` and every list hides the row
 * by default, while "deleted" brings back exactly what was removed so it can be
 * restored.
 */
const deletedScope = z.enum(['active', 'deleted', 'all']).default('active');

function deletionFilter(scope: 'active' | 'deleted' | 'all') {
  if (scope === 'all') return {};
  return scope === 'deleted' ? { deletedAt: { not: null } } : { deletedAt: null };
}

adminPeopleRouter.get(
  '/parents',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        search: z.string().trim().optional(),
        // Parents and staff (coaches + admins) are different lists, never one
        // mixed table. Comma-separated so Staff can fetch COACH and ADMIN together.
        role: z.string().default('PARENT'),
        /// Narrows the list to families with a child on this team.
        groupId: z.string().optional(),
        page: z.coerce.number().min(1).default(1),
        // 200 to match the other admin lists. The finance screen asks for 200
        // to fill its parent picker in one go, and against the old ceiling of
        // 100 that request simply 400'd.
        pageSize: z.coerce.number().min(1).max(200).default(25),
        deleted: deletedScope,
      })
      .parse(req.query);

    const roles = query.role
      .split(',')
      .map((r) => r.trim())
      .filter((r): r is (typeof ROLES)[number] => (ROLES as readonly string[]).includes(r));

    const ACTIVE_ENROLMENT = { in: ['ACTIVE' as const, 'PENDING' as const] };

    const roleFilter = {
      ...deletionFilter(query.deleted),
      role: { in: roles.length > 0 ? roles : ['PARENT' as const] },
      // A team filter only ever means "families with a child on that team".
      ...(query.groupId
        ? { children: { some: { isActive: true, deletedAt: null, enrollments: { some: { groupId: query.groupId, status: ACTIVE_ENROLMENT } } } } }
        : {}),
    };

    // Phone numbers are stored E.164 (+9725...), but a search box gets typed in
    // local format (05...) — a plain `contains` on the raw string would never
    // match, since the leading "0" breaks the substring. Normalising the query
    // (when it looks like a phone at all) and matching exactly fixes that.
    let normalizedSearchPhone: string | null = null;
    if (query.search) {
      try {
        normalizedSearchPhone = normalizePhone(query.search);
      } catch {
        normalizedSearchPhone = null;
      }
    }

    const where = query.search
      ? {
          ...roleFilter,
          OR: [
            { fullName: { contains: query.search, mode: 'insensitive' as const } },
            // Every word, any order: "כהן אמא של נועה" still finds "אמא של נועה כהן".
            {
              AND: query.search
                .split(/\s+/)
                .filter(Boolean)
                .map((word) => ({ fullName: { contains: word, mode: 'insensitive' as const } })),
            },
            { phone: { contains: query.search } },
            { secondaryPhone: { contains: query.search } },
            ...phonePartMatch(query.search),
            { email: { contains: query.search, mode: 'insensitive' as const } },
            ...(normalizedSearchPhone ? [{ phone: normalizedSearchPhone }, { secondaryPhone: normalizedSearchPhone }] : []),
            // A child's name finds their family — usually what the admin knows.
            { children: { some: { deletedAt: null, ...childNameMatch(query.search) } } },
          ],
        }
      : roleFilter;

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          coachedGroups: { select: { id: true, nameAr: true, nameHe: true, color: true } },
          children: {
            where: query.deleted === 'active' ? { isActive: true, deletedAt: null } : {},
            select: {
              id: true,
              firstName: true,
              lastName: true,
              grade: true,
              // The family editor edits these rows in place, so every field it
              // puts on screen has to come back — leaving `gender` out made it
              // render every child as MALE and hid the girls' teams from the
              // team picker.
              gender: true,
              // Same reason: the editor saves the birthday it shows, so a
              // missing one here would be written back as blank.
              birthDate: true,
              // The child's own login number, shown beside their guardian's
              // so an admin can see at a glance who has one.
              playerAccount: { select: { phone: true } },
              // The team each child plays on, listed beside their name.
              enrollments: {
                where: { status: ACTIVE_ENROLMENT },
                select: { id: true, groupId: true, status: true, group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
              },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    // Money lives in the Finance tab, not here — this list stays a directory,
    // and skipping the roll-up spares it every installment of every family.
    res.json(serialize({ items, total, page: query.page, pageSize: query.pageSize }));
  })
);

adminPeopleRouter.get(
  '/parents/:id',
  asyncHandler(async (req, res) => {
    const parent = await prisma.user.findUnique({
      where: { id: req.params.id },
      include: {
        children: {
          include: {
            enrollments: {
              include: {
                group: { select: { id: true, nameAr: true, nameHe: true, color: true } },
                subscription: { include: { installments: { orderBy: { sequence: 'asc' } }, payments: true } },
              },
            },
          },
        },
        notifications: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });

    if (!parent) throw ApiError.notFound('parent_not_found');
    res.json(serialize(parent));
  })
);

/// A child listed inline while creating its parent, so a family can be
/// entered — parent plus every one of their kids — in a single submission.
const inlineChildInput = z.object({
  firstName: z.string().trim().min(2).max(60),
  lastName: z.string().trim().min(2).max(60),
  gender: z.enum(['MALE', 'FEMALE']),
  grade: z.enum(GRADES),
  birthDate: z.string().nullable().optional(),
  medicalNotes: z.string().max(1000).nullable().optional(),
  /// The team to put the child on straight away, with its subscription.
  groupId: z.string().optional(),
});

const parentInput = z.object({
  phone: localPhone,
  /// A second guardian's phone — logs into this same account.
  secondaryPhone: localPhone.nullable().optional(),
  fullName: z.string().trim().min(2).max(120),
  /// One address, or several separated by commas.
  email: z.string().trim().max(400).refine((v) => v === '' || isEmailList(v), 'invalid_email').nullable().optional(),
  locale: z.enum(['he']).optional(),
  role: z.enum(ROLES).optional(),
  /// COACH only — the teams this account coaches.
  groupIds: z.array(z.string()).optional(),
  notes: z.string().max(1000).nullable().optional(),
  /// PARENT only — every child to create alongside the account.
  children: z.array(inlineChildInput).optional(),
});

/// Lets the admin pre-register a family or a staff account; a parent then logs
/// in by OTP, a coach/admin the same way. Optionally creates every listed
/// child in the same transaction, so a family walks in once and is done.
adminPeopleRouter.post(
  '/parents',
  asyncHandler(async (req, res) => {
    const body = parentInput.parse(req.body);
    const role = body.role ?? 'PARENT';

    /*
     * Every chosen team is checked before anything is written.
     *
     * The subscriptions are opened after the family exists, so a team that
     * turned out to be full would otherwise fail half way — leaving a family saved with some children on
     * no team. Refusing up front keeps it all-or-nothing.
     */
    const placements = role === 'PARENT' ? (body.children ?? []).filter((child) => child.groupId) : [];
    const season = placements.length > 0 ? await requireActiveSeason() : null;
    for (const child of placements) {
      const group = await prisma.group.findUnique({ where: { id: child.groupId! } });
      if (!group) throw ApiError.notFound('group_not_found');
      // Any team, whatever the child's grade or gender — the admin decides.
      await assertGroupHasCapacity(group.id);
    }

    const createdChildren: { id: string; groupId?: string }[] = [];

    const parent = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          phone: normalizePhone(body.phone),
          secondaryPhone: body.secondaryPhone ? normalizePhone(body.secondaryPhone) : null,
          fullName: body.fullName,
          email: joinEmails(body.email),
          locale: body.locale ?? 'he',
          role,
          // An admin entering a family is the approval. Without this the
          // PENDING default would send everyone the club adds by hand
          // straight to the waiting screen.
          approval: 'APPROVED',
          approvedAt: new Date(),
          notes: body.notes ?? null,
          ...(role === 'COACH' && body.groupIds?.length
            ? { coachedGroups: { connect: body.groupIds.map((id) => ({ id })) } }
            : {}),
        },
      });

      if (role === 'PARENT') {
        for (const { groupId, ...child } of body.children ?? []) {
          const row = await tx.child.create({
            data: { ...child, birthDate: child.birthDate ? new Date(child.birthDate) : null, parentId: created.id },
            select: { id: true },
          });
          createdChildren.push({ id: row.id, groupId });
        }
      }

      return tx.user.findUniqueOrThrow({
        where: { id: created.id },
        include: { children: true, coachedGroups: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
      });
    });

    // Each chosen team opens its subscription and instalment schedule too, the
    // same as enrolling from the child's row — without it the family owes
    // nothing and no payment could be recorded against them.
    for (const child of createdChildren) {
      if (!child.groupId || !season) continue;
      await createSubscriptionForChild({
        childId: child.id,
        groupId: child.groupId,
        seasonId: season.id,
        plan: 'INSTALLMENTS',
      });
    }

    res.status(201).json(serialize(parent));
  })
);

/**
 * Sport admins manage their own sport's people — never the super admin, and
 * never another sport's staff. Families are shared between sports and stay
 * editable by any admin who can see them.
 */
async function assertCanManageUser(req: Request, userId: string): Promise<void> {
  if (isSuperAdmin(req.user)) return;
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, sportId: true } });
  if (!target) return;
  const staff = target.role === 'ADMIN' || target.role === 'COACH';
  if (staff && target.sportId !== req.user!.sportId) throw ApiError.forbidden('other_sport_staff');
}

adminPeopleRouter.patch(
  '/parents/:id',
  asyncHandler(async (req, res) => {
    const { groupIds, ...body } = parentInput.omit({ children: true }).partial().parse(req.body);
    await assertCanManageUser(req, req.params.id);

    const before = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { phone: true, secondaryPhone: true, role: true },
    });
    if (!before) throw ApiError.notFound('user_not_found');
    // An admin edits their own details here, but not their own role: one click
    // would lock them out of the admin.
    if (req.params.id === req.user!.id && body.role && body.role !== before.role) {
      throw ApiError.forbidden('cannot_change_own_role');
    }

    const parent = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        ...body,
        phone: body.phone ? normalizePhone(body.phone) : undefined,
        secondaryPhone: body.secondaryPhone === undefined ? undefined : body.secondaryPhone ? normalizePhone(body.secondaryPhone) : null,
        email: body.email === undefined ? undefined : joinEmails(body.email),
        // Replaces the whole team set — the UI always sends the complete list.
        coachedGroups: groupIds ? { set: groupIds.map((id) => ({ id })) } : undefined,
      },
      include: { coachedGroups: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
    });

    // A number taken off the account, or a change of role, ends every session
    // the account has open — a guardian removed from a family must not stay
    // signed in to it, and a demoted admin must not keep admin rights.
    if (
      parent.phone !== before.phone ||
      parent.secondaryPhone !== before.secondaryPhone ||
      parent.role !== before.role
    ) {
      await revokeAllUserTokens(parent.id);
    }

    res.json(serialize(parent));
  })
);

/**
 * Removes a family from every list, reversibly.
 *
 * Nothing is erased: a hard delete would cascade through the children to their
 * subscriptions and payments, destroying the record of money the club actually
 * took. The row is stamped instead, and the children are stamped with the very
 * same instant — which is what lets a restore tell "deleted along with the
 * parent" apart from "deleted on their own earlier", and leave the latter
 * deleted.
 */
adminPeopleRouter.delete(
  '/parents/:id',
  asyncHandler(async (req, res) => {
    if (req.params.id === req.user!.id) throw ApiError.badRequest('cannot_delete_self');
    await assertCanManageUser(req, req.params.id);

    const parent = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!parent) throw ApiError.notFound('user_not_found');

    const deletedAt = new Date();

    const [, children] = await prisma.$transaction([
      prisma.user.update({ where: { id: parent.id }, data: { deletedAt, isActive: false } }),
      // Both markers, matching what deleting a child on its own does. Stamping
      // only `deletedAt` left the two disagreeing, and a query that checked
      // `isActive` alone — the attendance roster did — kept the child listed.
      prisma.child.updateMany({ where: { parentId: parent.id, deletedAt: null }, data: { deletedAt, isActive: false } }),
    ]);
    await revokeAllUserTokens(parent.id);

    res.json({ ok: true, deletedAt: deletedAt.toISOString(), childrenRemoved: children.count });
  })
);

adminPeopleRouter.post(
  '/parents/:id/restore',
  asyncHandler(async (req, res) => {
    await assertCanManageUser(req, req.params.id);
    const parent = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: { id: true, deletedAt: true },
    });
    if (!parent) throw ApiError.notFound('user_not_found');
    if (!parent.deletedAt) throw ApiError.badRequest('not_deleted');

    const [, children] = await prisma.$transaction([
      prisma.user.update({ where: { id: parent.id }, data: { deletedAt: null, isActive: true } }),
      // Only the children that went with this parent — one deleted separately
      // beforehand carries a different timestamp and stays deleted.
      prisma.child.updateMany({
        where: { parentId: parent.id, deletedAt: parent.deletedAt },
        data: { deletedAt: null, isActive: true },
      }),
    ]);

    res.json({ ok: true, childrenRestored: children.count });
  })
);

adminPeopleRouter.delete(
  '/children/:id',
  asyncHandler(async (req, res) => {
    const child = await prisma.child.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!child) throw ApiError.notFound('child_not_found');

    const updated = await prisma.child.update({
      where: { id: child.id },
      data: { deletedAt: new Date(), isActive: false },
      select: { deletedAt: true },
    });

    res.json({ ok: true, deletedAt: updated.deletedAt });
  })
);

adminPeopleRouter.post(
  '/children/:id/restore',
  asyncHandler(async (req, res) => {
    const child = await prisma.child.findUnique({
      where: { id: req.params.id },
      select: { id: true, deletedAt: true, parent: { select: { deletedAt: true } } },
    });
    if (!child) throw ApiError.notFound('child_not_found');
    if (!child.deletedAt) throw ApiError.badRequest('not_deleted');
    // Restoring a child under a deleted parent would leave them orphaned in
    // every list, since those all hide the parent.
    if (child.parent.deletedAt) throw ApiError.badRequest('parent_is_deleted');

    await prisma.child.update({ where: { id: child.id }, data: { deletedAt: null, isActive: true } });
    res.json({ ok: true });
  })
);

// ===========================================================================
// Children
// ===========================================================================

adminPeopleRouter.get(
  '/children',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        search: z.string().trim().optional(),
        groupId: z.string().optional(),
        grade: z.enum(GRADES).optional(),
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
        deleted: deletedScope,
      })
      .parse(req.query);

    const where = {
      // A deleted child may well be inactive too, so `isActive` only narrows
      // the live list.
      ...(query.deleted === 'active' ? { isActive: true } : {}),
      ...deletionFilter(query.deleted),
      ...(query.grade ? { grade: query.grade } : {}),
      ...(query.groupId
        ? { enrollments: { some: { groupId: query.groupId, status: { in: ['ACTIVE' as const, 'PENDING' as const] } } } }
        : {}),
      ...(query.search ? childNameMatch(query.search) : {}),
    };

    const [items, total] = await Promise.all([
      prisma.child.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: {
          parent: { select: { id: true, fullName: true, phone: true } },
          consents: { select: { type: true, acceptedAt: true } },
          enrollments: {
            include: {
              group: { select: { id: true, nameAr: true, nameHe: true, color: true } },
              subscription: { select: { id: true, status: true, totalAmount: true, plan: true } },
            },
          },
        },
      }),
      prisma.child.count({ where }),
    ]);

    res.json(serialize({ items, total, page: query.page, pageSize: query.pageSize }));
  })
);

/**
 * GET /api/admin/children/linkable?search= — the children an admin can attach
 * to a family, ordered by how much they need one.
 *
 * `Child.parentId` is required, so no child is literally parentless. What the
 * club means by "has no parent" is a child still hanging off the stand-in
 * guardian the import created, whose +9725000000NN number nobody can be
 * reached on. Those come first; children already on a real family follow, and
 * carry `hasRealParent` so the screen can warn that picking one moves them off
 * the family they are on now.
 */
adminPeopleRouter.get(
  '/children/linkable',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ search: z.string().trim().optional(), limit: z.coerce.number().min(1).max(200).default(50) })
      .parse(req.query);

    const children = await prisma.child.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(query.search ? childNameMatch(query.search) : {}),
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        grade: true,
        gender: true,
        parent: { select: { id: true, fullName: true, phone: true, deletedAt: true } },
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          select: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
        },
      },
    });

    const items = children
      .map((child) => ({
        id: child.id,
        firstName: child.firstName,
        lastName: child.lastName,
        grade: child.grade,
        gender: child.gender,
        teams: child.enrollments.map((e) => e.group),
        hasRealParent: !isPlaceholderPhone(child.parent.phone) && !child.parent.deletedAt,
        parent: { id: child.parent.id, fullName: child.parent.fullName, phone: child.parent.phone },
      }))
      // Unparented first — that is the pile the admin is working through —
      // then everyone else, each group alphabetical from the query above.
      .sort((a, b) => Number(a.hasRealParent) - Number(b.hasRealParent))
      .slice(0, query.limit);

    res.json(serialize({ items, unparented: items.filter((i) => !i.hasRealParent).length }));
  })
);

const adminChildInput = z.object({
  parentId: z.string(),
  firstName: z.string().trim().min(2).max(60),
  lastName: z.string().trim().min(2).max(60),
  birthDate: z.string().nullable().optional(),
  gender: z.enum(['MALE', 'FEMALE']),
  grade: z.enum(GRADES),
  nationalId: z.string().max(20).nullable().optional(),
  medicalNotes: z.string().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
  /// The child's own login number, sitting beside their guardian's. Empty or
  /// null takes the login away. Handled apart from the columns below because
  /// it is not a column: it creates, renames or deletes a User.
  playerPhone: localPhone.nullable().optional().or(z.literal('')),
});

adminPeopleRouter.post(
  '/children',
  asyncHandler(async (req, res) => {
    const { playerPhone, ...fields } = adminChildInput.parse(req.body);

    const child = await prisma.child.create({
      data: { ...fields, birthDate: fields.birthDate ? new Date(fields.birthDate) : null },
    });

    if (playerPhone) await setPlayerPhone(child.id, playerPhone);

    res.status(201).json(serialize(child));
  })
);

/**
 * Corrects a child in place — including moving them to a different family.
 *
 * Reassigning the parent matters more than it looks: the roster was imported
 * with a placeholder guardian per child, so fixing a family means pointing an
 * existing child at the real parent. Without this the only way to do that was
 * to create the child again under the right parent and delete the old row —
 * which registered them as a brand-new person, opened a second subscription,
 * and left their attendance history stranded on the deleted row.
 */
adminPeopleRouter.patch(
  '/children/:id',
  asyncHandler(async (req, res) => {
    const { playerPhone, ...body } = adminChildInput.partial().parse(req.body);

    // Before the column writes below: a number already in use throws, and it
    // should throw before the rest of the edit has been applied.
    if (playerPhone !== undefined) await setPlayerPhone(req.params.id, playerPhone || null);

    if (body.parentId) {
      const parent = await prisma.user.findUnique({
        where: { id: body.parentId },
        select: { id: true, role: true, deletedAt: true },
      });
      if (!parent) throw ApiError.notFound('parent_not_found');
      // A child hangs off a family, never off a coach or an admin account, and
      // never off one that has been removed.
      if (parent.role !== 'PARENT') throw ApiError.badRequest('not_a_parent');
      if (parent.deletedAt) throw ApiError.badRequest('parent_is_deleted');
    }

    // Who the child is leaving, so a stand-in guardian left with nobody can be
    // cleared away below.
    const before = body.parentId
      ? await prisma.child.findUnique({
          where: { id: req.params.id },
          select: { parentId: true, parent: { select: { id: true, fullName: true, phone: true, role: true } } },
        })
      : null;

    const child = await prisma.child.update({
      where: { id: req.params.id },
      data: {
        ...body,
        birthDate: body.birthDate === undefined ? undefined : body.birthDate ? new Date(body.birthDate) : null,
      },
      include: { parent: { select: { id: true, fullName: true, phone: true } } },
    });

    /*
     * A stand-in guardian exists only to hold a child until a real family is
     * known. Once its last child is re-pointed it is an empty row that would
     * otherwise sit in the directory forever, so it goes — the same cleanup
     * scripts/import-parents.ts does after re-pointing.
     *
     * Strictly after the update, and only when childless: Child.parent
     * cascades, so deleting a guardian that still owns a child would take the
     * child, its enrolment and its subscription with it.
     */
    let releasedPlaceholder: { id: string; fullName: string } | null = null;
    const old = before?.parent;
    if (old && old.id !== child.parentId && old.role === 'PARENT' && isPlaceholderPhone(old.phone)) {
      const remaining = await prisma.child.count({ where: { parentId: old.id } });
      if (remaining === 0) {
        await prisma.user.delete({ where: { id: old.id } });
        releasedPlaceholder = { id: old.id, fullName: old.fullName };
      }
    }

    res.json(serialize({ ...child, releasedPlaceholder }));
  })
);

// ===========================================================================
// Enrollments — move a child between groups
// ===========================================================================

adminPeopleRouter.post(
  '/enrollments',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        childId: z.string(),
        groupId: z.string(),
        status: z.enum(['PENDING', 'ACTIVE', 'PAUSED', 'CANCELLED']).optional(),
        /// Skips the capacity check when the admin knowingly overbooks.
        force: z.boolean().optional(),
        /// Opens the subscription and its instalment schedule at the same time.
        /// Without this the family is enrolled but owes nothing, so no payment
        /// can ever be recorded against them.
        createSubscription: z.boolean().default(false),
        plan: z.enum(['FULL', 'INSTALLMENTS']).default('INSTALLMENTS'),
        pricePlanId: z.string().nullable().optional(),
      })
      .parse(req.body);

    const season = await requireActiveSeason();
    if (!body.force) await assertGroupHasCapacity(body.groupId);

    if (body.createSubscription) {
      const result = await createSubscriptionForChild({
        childId: body.childId,
        groupId: body.groupId,
        seasonId: season.id,
        plan: body.plan,
        pricePlanId: body.pricePlanId ?? null,
      });

      res.status(201).json(serialize(result));
      return;
    }

    const enrollment = await prisma.enrollment.upsert({
      where: { childId_groupId_seasonId: { childId: body.childId, groupId: body.groupId, seasonId: season.id } },
      create: { childId: body.childId, groupId: body.groupId, seasonId: season.id, status: body.status ?? 'ACTIVE' },
      update: { status: body.status ?? 'ACTIVE', leftAt: null },
      include: { group: true, child: true },
    });

    res.status(201).json(serialize(enrollment));
  })
);

adminPeopleRouter.patch(
  '/enrollments/:id',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        status: z.enum(['PENDING', 'ACTIVE', 'PAUSED', 'CANCELLED']).optional(),
        groupId: z.string().optional(),
        notes: z.string().max(500).nullable().optional(),
      })
      .parse(req.body);

    const enrollment = await prisma.enrollment.update({
      where: { id: req.params.id },
      data: {
        ...body,
        leftAt: body.status === 'CANCELLED' ? new Date() : undefined,
        // A move starts the child on the new team today. Keeping the first
        // team's date put them on the new team's older practices.
        joinedAt: body.groupId ? new Date() : undefined,
      },
      include: { group: true, child: true },
    });

    res.json(serialize(enrollment));
  })
);

adminPeopleRouter.delete(
  '/enrollments/:id',
  asyncHandler(async (req, res) => {
    const subscription = await prisma.subscription.findUnique({ where: { enrollmentId: req.params.id } });
    if (subscription) throw ApiError.conflict('enrollment_has_subscription');

    await prisma.enrollment.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);
