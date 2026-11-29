import { Router } from 'express';
import { z } from 'zod';
import { rawPrisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { isSuperAdmin } from '../../middleware/auth';

/*
 * Halls (אולמות), per sport.
 *
 * A sport's admin keeps their own sport's halls; the super admin keeps every
 * sport's. A practice stores its hall by name, so renaming a hall renames it
 * on that sport's practices too, and deleting one leaves the practices
 * holding the name (nothing about a practice is lost).
 */
export const adminHallsRouter = Router();

/// The sport this admin may manage halls for, or null for "any" (super admin).
function ownSport(user: { sportId?: string | null } | undefined): string | null {
  return user?.sportId ?? null;
}

function assertHallAccess(user: { sportId?: string | null } | undefined, sportId: string) {
  const own = ownSport(user);
  if (own && own !== sportId) throw ApiError.forbidden('hall_not_yours');
}

/// How many weekly practices (this season) use each hall name, per sport.
async function usage(sportIds: string[] | null) {
  const slots = await rawPrisma.practiceSlot.findMany({
    where: { isActive: true, group: { isActive: true, season: { isActive: true, ...(sportIds ? { sportId: { in: sportIds } } : {}) } } },
    select: { locationHe: true, groupId: true, group: { select: { season: { select: { sportId: true } } } } },
  });
  const map = new Map<string, { practices: number; teams: Set<string> }>();
  for (const slot of slots) {
    const key = `${slot.group.season.sportId}|${slot.locationHe.replace(/\s+/g, ' ').trim()}`;
    const entry = map.get(key) ?? { practices: 0, teams: new Set<string>() };
    entry.practices += 1;
    entry.teams.add(slot.groupId);
    map.set(key, entry);
  }
  return map;
}

// GET /api/admin/halls?sportId= — a sport admin's own halls; the super admin's every sport (or one)
adminHallsRouter.get(
  '/halls',
  asyncHandler(async (req, res) => {
    const requested = z.string().optional().parse(req.query.sportId) || null;
    const sportId = ownSport(req.user) ?? requested;
    const halls = await rawPrisma.hall.findMany({
      where: sportId ? { sportId } : {},
      orderBy: [{ sportId: 'asc' }, { nameHe: 'asc' }],
    });
    const used = await usage(sportId ? [sportId] : null);
    res.json(
      serialize(
        halls.map((h) => {
          const u = used.get(`${h.sportId}|${h.nameHe}`);
          return { ...h, practices: u?.practices ?? 0, teams: u?.teams.size ?? 0 };
        })
      )
    );
  })
);

const hallInput = z.object({
  sportId: z.string().optional(),
  nameHe: z.string().trim().min(2).max(120),
  addressHe: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(300).nullable().optional(),
});

adminHallsRouter.post(
  '/halls',
  asyncHandler(async (req, res) => {
    const body = hallInput.parse(req.body);
    const sportId = ownSport(req.user) ?? body.sportId;
    if (!sportId) throw ApiError.badRequest('sport_required');
    if (!(await rawPrisma.sport.findUnique({ where: { id: sportId } }))) throw ApiError.badRequest('sport_required');

    const name = body.nameHe.replace(/\s+/g, ' ');
    const exists = await rawPrisma.hall.findUnique({ where: { sportId_nameHe: { sportId, nameHe: name } } });
    if (exists) throw ApiError.conflict('hall_exists');
    const hall = await rawPrisma.hall.create({
      data: { sportId, nameHe: name, addressHe: body.addressHe || null, notes: body.notes || null },
    });
    res.status(201).json(serialize(hall));
  })
);

// PATCH /api/admin/halls/:id — a new name follows onto the sport's practices
adminHallsRouter.patch(
  '/halls/:id',
  asyncHandler(async (req, res) => {
    const body = hallInput.omit({ sportId: true }).partial().parse(req.body);
    const hall = await rawPrisma.hall.findUnique({ where: { id: req.params.id } });
    if (!hall) throw ApiError.notFound('hall_not_found');
    assertHallAccess(req.user, hall.sportId);

    const name = body.nameHe?.replace(/\s+/g, ' ');
    if (name && name !== hall.nameHe) {
      const clash = await rawPrisma.hall.findUnique({ where: { sportId_nameHe: { sportId: hall.sportId, nameHe: name } } });
      if (clash) throw ApiError.conflict('hall_exists');
    }

    const saved = await rawPrisma.$transaction(async (tx) => {
      const updated = await tx.hall.update({
        where: { id: hall.id },
        data: {
          ...(name ? { nameHe: name } : {}),
          ...(body.addressHe !== undefined ? { addressHe: body.addressHe || null } : {}),
          ...(body.notes !== undefined ? { notes: body.notes || null } : {}),
        },
      });
      if (name && name !== hall.nameHe) {
        await tx.practiceSlot.updateMany({
          where: { locationHe: hall.nameHe, group: { season: { sportId: hall.sportId } } },
          data: { locationHe: name, locationAr: name },
        });
      }
      return updated;
    });
    res.json(serialize(saved));
  })
);

adminHallsRouter.delete(
  '/halls/:id',
  asyncHandler(async (req, res) => {
    const hall = await rawPrisma.hall.findUnique({ where: { id: req.params.id } });
    if (!hall) throw ApiError.notFound('hall_not_found');
    assertHallAccess(req.user, hall.sportId);
    await rawPrisma.hall.delete({ where: { id: hall.id } });
    res.json({ ok: true, superAdmin: isSuperAdmin(req.user) });
  })
);
