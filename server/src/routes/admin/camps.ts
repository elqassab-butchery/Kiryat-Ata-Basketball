import { Router } from 'express';
import { z } from 'zod';
import { Grade } from '@prisma/client';
import { rawPrisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize, toNumber } from '../../lib/serialize';
import { isSuperAdmin } from '../../middleware/auth';
import { campAccess, campAudience, campInvitationStats, campSummary, holdsPlace, inviteToCamp } from '../../services/camps';

/// Camps, as the club runs them: create, edit, and handle who signed up.
export const adminCampsRouter = Router();

const timeish = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const campInput = z.object({
  sportId: z.string().nullable().optional(),
  kind: z.enum(['PASSOVER', 'SUMMER', 'OTHER']),
  nameHe: z.string().trim().min(2).max(120),
  descriptionHe: z.string().trim().max(2000).nullable().optional(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  dailyStart: timeish,
  dailyEnd: timeish,
  locationHe: z.string().trim().min(2).max(200),
  price: z.coerce.number().min(0).max(100_000),
  siblingDiscount: z.coerce.number().min(0).max(100_000).default(0),
  capacity: z.coerce.number().int().min(1).max(2000),
  grades: z.array(z.nativeEnum(Grade)).default([]),
  registrationOpen: z.boolean().default(true),
  /// Send the invitation to the families it is for, right away.
  invite: z.boolean().optional(),
});

async function loadCamp(id: string) {
  const camp = await rawPrisma.camp.findUnique({ where: { id } });
  if (!camp || !camp.isActive) throw ApiError.notFound('camp_not_found');
  return camp;
}

// GET /api/admin/camps — the camps this admin can see, with numbers
adminCampsRouter.get(
  '/camps',
  asyncHandler(async (req, res) => {
    const own = req.user?.sportId;
    const camps = await rawPrisma.camp.findMany({
      where: { isActive: true, ...(own ? { OR: [{ sportId: own }, { sportId: null }] } : {}) },
      orderBy: { startDate: 'asc' },
      include: { registrations: { select: { status: true, price: true, paidAmount: true } } },
    });
    const rows = await Promise.all(
      camps.map(async ({ registrations, ...camp }) => ({
        ...camp,
        canEdit: campAccess(req.user, camp, true),
        ...campSummary(camp, registrations),
        ...(await campInvitationStats(camp)),
      }))
    );
    res.json(serialize(rows));
  })
);

// POST /api/admin/camps — a sport admin's camp is always their own sport's
adminCampsRouter.post(
  '/camps',
  asyncHandler(async (req, res) => {
    const { invite, ...body } = campInput.parse(req.body);
    if (body.endDate < body.startDate) throw ApiError.badRequest('camp_dates');
    const sportId = isSuperAdmin(req.user) ? body.sportId ?? null : req.user!.sportId!;
    const camp = await rawPrisma.camp.create({ data: { ...body, sportId } });
    // The camp is saved whatever happens to the invitation; a failed send is
    // reported, and the card's "send invitation" button can try again.
    let invited: { families: number; children: number } | null = null;
    let inviteError: string | null = null;
    if (invite && camp.registrationOpen) {
      try {
        invited = await inviteToCamp(camp.id);
      } catch (err) {
        inviteError = err instanceof ApiError ? err.code : 'invite_failed';
        console.error('[camps] invitation failed', err);
      }
    }
    res.status(201).json(serialize({ ...camp, invited, inviteError }));
  })
);

adminCampsRouter.put(
  '/camps/:id',
  asyncHandler(async (req, res) => {
    const camp = await loadCamp(req.params.id);
    if (!campAccess(req.user, camp, true)) throw ApiError.forbidden('camp_not_yours');
    const { invite: _invite, ...body } = campInput.partial().parse(req.body);
    const start = body.startDate ?? camp.startDate;
    const end = body.endDate ?? camp.endDate;
    if (end < start) throw ApiError.badRequest('camp_dates');
    const { sportId, ...rest } = body;
    const saved = await rawPrisma.camp.update({
      where: { id: camp.id },
      data: { ...rest, ...(isSuperAdmin(req.user) && sportId !== undefined ? { sportId } : {}) },
    });
    res.json(serialize(saved));
  })
);

// DELETE — gone for good when nobody signed up, otherwise archived with its history
adminCampsRouter.delete(
  '/camps/:id',
  asyncHandler(async (req, res) => {
    const camp = await loadCamp(req.params.id);
    if (!campAccess(req.user, camp, true)) throw ApiError.forbidden('camp_not_yours');
    const used = await rawPrisma.campRegistration.count({ where: { campId: camp.id } });
    if (used === 0) await rawPrisma.camp.delete({ where: { id: camp.id } });
    else await rawPrisma.camp.update({ where: { id: camp.id }, data: { isActive: false, registrationOpen: false } });
    res.json({ ok: true, archived: used > 0 });
  })
);

// POST /api/admin/camps/:id/invite — invite every family the camp is for that has not answered
adminCampsRouter.post(
  '/camps/:id/invite',
  asyncHandler(async (req, res) => {
    const camp = await loadCamp(req.params.id);
    if (!campAccess(req.user, camp)) throw ApiError.forbidden('camp_not_yours');
    if (!camp.registrationOpen) throw ApiError.badRequest('camp_closed');
    res.json(await inviteToCamp(camp.id));
  })
);

// GET /api/admin/camps/:id/registrations — every child the camp is for, and where each stands
adminCampsRouter.get(
  '/camps/:id/registrations',
  asyncHandler(async (req, res) => {
    const camp = await loadCamp(req.params.id);
    if (!campAccess(req.user, camp)) throw ApiError.forbidden('camp_not_yours');

    const [audience, regs] = await Promise.all([
      campAudience(camp),
      rawPrisma.campRegistration.findMany({
        where: { campId: camp.id },
        include: {
          child: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              grade: true,
              gender: true,
              medicalNotes: true,
              parent: { select: { id: true, fullName: true, phone: true, email: true } },
            },
          },
        },
      }),
    ]);

    const byChild = new Map(regs.map((r) => [r.childId, r]));
    const invitedIds = new Set(audience.map((c) => c.id));

    const rowFor = (child: { id: string; firstName: string; lastName: string; grade: string; gender: string; medicalNotes: string | null; parent: { id: string; fullName: string; phone: string; email: string | null } }, invited: boolean) => {
      const reg = byChild.get(child.id) ?? null;
      const state = !reg ? 'NO_ANSWER' : holdsPlace(reg.status) ? 'REGISTERED' : reg.status === 'DECLINED' ? 'DECLINED' : 'CANCELLED';
      return {
        child: { id: child.id, firstName: child.firstName, lastName: child.lastName, grade: child.grade, gender: child.gender, medicalNotes: child.medicalNotes },
        parent: { id: child.parent.id, fullName: child.parent.fullName, phone: child.parent.phone, email: child.parent.email },
        invited,
        state,
        registration: reg
          ? { id: reg.id, status: reg.status, price: reg.price, paidAmount: reg.paidAmount, paidAt: reg.paidAt, method: reg.method, createdAt: reg.createdAt }
          : null,
      };
    };

    const rows = [
      ...audience.map((c) => rowFor(c, true)),
      // Signed up although no longer in the camp's grades or teams — still theirs.
      ...regs.filter((r) => !invitedIds.has(r.childId)).map((r) => rowFor(r.child, false)),
    ];
    res.json(serialize({ invitedAt: camp.invitedAt, rows }));
  })
);

// POST /api/admin/camps/:id/registrations — the club records an answer a family gave by phone
adminCampsRouter.post(
  '/camps/:id/registrations',
  asyncHandler(async (req, res) => {
    const body = z.object({ childId: z.string(), status: z.enum(['PENDING', 'CONFIRMED', 'DECLINED']) }).parse(req.body);
    const camp = await loadCamp(req.params.id);
    if (!campAccess(req.user, camp)) throw ApiError.forbidden('camp_not_yours');
    const child = await rawPrisma.child.findFirst({ where: { id: body.childId, deletedAt: null }, select: { id: true, parentId: true } });
    if (!child) throw ApiError.notFound('child_not_found');

    if (holdsPlace(body.status)) {
      const taken = await rawPrisma.campRegistration.count({ where: { campId: camp.id, status: { in: ['PENDING', 'CONFIRMED'] }, childId: { not: child.id } } });
      if (taken >= camp.capacity) throw ApiError.conflict('camp_full');
    }
    // Sibling discount: a further child of a family already signed up.
    const siblings = await rawPrisma.campRegistration.count({
      where: { campId: camp.id, status: { in: ['PENDING', 'CONFIRMED'] }, child: { parentId: child.parentId }, childId: { not: child.id } },
    });
    const price = Math.max(0, toNumber(camp.price) - (siblings > 0 ? toNumber(camp.siblingDiscount) : 0));

    const saved = await rawPrisma.campRegistration.upsert({
      where: { campId_childId: { campId: camp.id, childId: child.id } },
      create: { campId: camp.id, childId: child.id, status: body.status, price },
      update: { status: body.status, ...(holdsPlace(body.status) ? { price } : {}) },
    });
    res.status(201).json(serialize(saved));
  })
);

// PATCH /api/admin/camp-registrations/:id — confirm, cancel, record a payment
adminCampsRouter.patch(
  '/camp-registrations/:id',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        status: z.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'DECLINED']).optional(),
        paidAmount: z.coerce.number().min(0).max(100_000).optional(),
        method: z.enum(['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER', 'MASLAKA', 'OTHER']).nullable().optional(),
        notes: z.string().trim().max(300).nullable().optional(),
      })
      .parse(req.body);

    const reg = await rawPrisma.campRegistration.findUnique({ where: { id: req.params.id }, include: { camp: true } });
    if (!reg) throw ApiError.notFound('registration_not_found');
    if (!campAccess(req.user, reg.camp)) throw ApiError.forbidden('camp_not_yours');

    const paying = body.paidAmount !== undefined;
    const saved = await rawPrisma.campRegistration.update({
      where: { id: reg.id },
      data: {
        ...(body.status ? { status: body.status } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(paying
          ? {
              paidAmount: body.paidAmount,
              paidAt: body.paidAmount! > 0 ? new Date() : null,
              method: body.paidAmount! > 0 ? body.method ?? reg.method ?? 'CASH' : null,
              // Paying for a place is as good as confirming it.
              ...(body.paidAmount! > 0 && !body.status && reg.status === 'PENDING' ? { status: 'CONFIRMED' as const } : {}),
            }
          : {}),
      },
    });
    res.json(serialize({ ...saved, fullyPaid: toNumber(saved.paidAmount) >= toNumber(saved.price) }));
  })
);
