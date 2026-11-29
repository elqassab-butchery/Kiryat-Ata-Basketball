import { Router } from 'express';
import { z } from 'zod';
import { prisma, rawPrisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { round2, serialize, toNumber } from '../lib/serialize';
import { currentSportId } from '../lib/sport-context';
import { campSummary, holdsPlace } from '../services/camps';

/*
 * Camps, as a family sees them: what is on, which of their children can go,
 * and one tap to sign them up. The club confirms; payment is arranged with
 * the club as for the season (see the payment instructions on the page).
 */
export const campsRouter = Router();

function today(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

// GET /api/camps — camps of this sport and of the whole club, and the family's sign-ups
campsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const sportId = currentSportId();
    const [camps, children] = await Promise.all([
      rawPrisma.camp.findMany({
        where: { isActive: true, endDate: { gte: today() }, OR: [{ sportId: null }, ...(sportId ? [{ sportId }] : [])] },
        orderBy: { startDate: 'asc' },
        include: {
          sport: { select: { id: true, nameHe: true, nameAr: true, icon: true, color: true } },
          registrations: { select: { status: true, price: true, paidAmount: true } },
        },
      }),
      prisma.child.findMany({
        where: { parentId: req.user!.id, deletedAt: null },
        orderBy: { birthDate: 'asc' },
        select: { id: true, firstName: true, lastName: true, grade: true },
      }),
    ]);

    const mine = await rawPrisma.campRegistration.findMany({
      where: { childId: { in: children.map((c) => c.id) }, campId: { in: camps.map((c) => c.id) } },
      select: { id: true, campId: true, childId: true, status: true, price: true, paidAmount: true, createdAt: true },
    });

    res.json(
      serialize({
        children,
        camps: camps.map(({ registrations, ...camp }) => {
          const summary = campSummary(camp, registrations);
          return {
            ...camp,
            spotsLeft: summary.spotsLeft,
            eligibleChildIds: children.filter((c) => camp.grades.length === 0 || camp.grades.includes(c.grade)).map((c) => c.id),
            registrations: mine.filter((r) => r.campId === camp.id),
          };
        }),
      })
    );
  })
);

// POST /api/camps/:id/register — sign up one or more children; siblings get the discount
campsRouter.post(
  '/:id/register',
  asyncHandler(async (req, res) => {
    const { childIds } = z.object({ childIds: z.array(z.string()).min(1).max(10) }).parse(req.body);

    const camp = await rawPrisma.camp.findUnique({ where: { id: req.params.id } });
    if (!camp || !camp.isActive || camp.endDate < today()) throw ApiError.notFound('camp_not_found');
    if (!camp.registrationOpen) throw ApiError.badRequest('camp_closed');

    const children = await prisma.child.findMany({
      where: { id: { in: childIds }, parentId: req.user!.id, deletedAt: null },
      select: { id: true, grade: true },
    });
    if (children.length !== childIds.length) throw ApiError.forbidden('not_your_child');
    if (camp.grades.length && children.some((c) => !camp.grades.includes(c.grade))) throw ApiError.badRequest('camp_wrong_grade');

    const result = await rawPrisma.$transaction(async (tx) => {
      const taken = await tx.campRegistration.count({ where: { campId: camp.id, status: { in: ['PENDING', 'CONFIRMED'] } } });
      const existing = await tx.campRegistration.findMany({
        where: { campId: camp.id, child: { parentId: req.user!.id } },
        select: { id: true, childId: true, status: true },
      });
      const fresh = children.filter((c) => !existing.some((e) => e.childId === c.id && holdsPlace(e.status)));
      if (taken + fresh.length > camp.capacity) throw ApiError.conflict('camp_full');

      // The family's first child pays full price; every further one gets the sibling discount.
      let already = existing.filter((e) => holdsPlace(e.status)).length;
      const price = toNumber(camp.price);
      const discount = toNumber(camp.siblingDiscount);

      for (const child of fresh) {
        const childPrice = round2(Math.max(0, already > 0 ? price - discount : price));
        already += 1;
        const cancelled = existing.find((e) => e.childId === child.id);
        if (cancelled) {
          await tx.campRegistration.update({
            where: { id: cancelled.id },
            data: { status: 'PENDING', price: childPrice, paidAmount: 0, paidAt: null, method: null },
          });
        } else {
          await tx.campRegistration.create({ data: { campId: camp.id, childId: child.id, price: childPrice } });
        }
      }
      return { registered: fresh.length };
    });

    res.status(201).json(result);
  })
);

// POST /api/camps/:id/decline — "not this time" for one child, so the club stops asking
campsRouter.post(
  '/:id/decline',
  asyncHandler(async (req, res) => {
    const { childId } = z.object({ childId: z.string() }).parse(req.body);
    const camp = await rawPrisma.camp.findUnique({ where: { id: req.params.id } });
    if (!camp || !camp.isActive) throw ApiError.notFound('camp_not_found');
    const child = await prisma.child.findFirst({ where: { id: childId, parentId: req.user!.id, deletedAt: null }, select: { id: true } });
    if (!child) throw ApiError.forbidden('not_your_child');

    const existing = await rawPrisma.campRegistration.findUnique({ where: { campId_childId: { campId: camp.id, childId } } });
    if (existing && toNumber(existing.paidAmount) > 0) throw ApiError.badRequest('camp_already_paid');
    await rawPrisma.campRegistration.upsert({
      where: { campId_childId: { campId: camp.id, childId } },
      create: { campId: camp.id, childId, status: 'DECLINED', price: camp.price },
      update: { status: 'DECLINED' },
    });
    res.json({ ok: true });
  })
);

// DELETE /api/camps/registrations/:id — a family can withdraw while nothing is paid yet
campsRouter.delete(
  '/registrations/:id',
  asyncHandler(async (req, res) => {
    const reg = await rawPrisma.campRegistration.findUnique({
      where: { id: req.params.id },
      include: { child: { select: { parentId: true } } },
    });
    if (!reg || reg.child.parentId !== req.user!.id) throw ApiError.notFound('registration_not_found');
    if (toNumber(reg.paidAmount) > 0) throw ApiError.badRequest('camp_already_paid');
    await rawPrisma.campRegistration.update({ where: { id: reg.id }, data: { status: 'CANCELLED' } });
    res.json({ ok: true });
  })
);
