import { Router } from 'express';
import { z } from 'zod';
import { Approval } from '@prisma/client';
import { prisma } from '../../prisma';
import { asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { approveRegistration, declineRegistration, linkRegistrationToFamily } from '../../services/registration';
import { findTwinsInOtherFamilies } from '../../services/duplicates';

/**
 * Families waiting to be let into the club.
 *
 * Mounted under adminRouter, which already requires an admin — see
 * routes/admin/index.ts.
 */
export const adminRegistrationsRouter = Router();

// ---------------------------------------------------------------------------
// GET /api/admin/registrations?status=PENDING
// ---------------------------------------------------------------------------
adminRegistrationsRouter.get(
  '/registrations',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ status: z.nativeEnum(Approval).optional() })
      .parse(req.query);

    const requests = await prisma.registrationRequest.findMany({
      where: query.status ? { status: query.status } : {},
      // Oldest first: a family that has been waiting longest is the one to
      // answer next, which is the opposite of how most of these lists sort.
      orderBy: { createdAt: 'asc' },
      include: {
        user: { select: { id: true, fullName: true, phone: true, email: true, locale: true, createdAt: true, marketingWhatsapp: true, marketingEmail: true } },
        reviewedBy: { select: { id: true, fullName: true } },
        children: {
          include: { preferredGroup: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
          orderBy: { firstName: 'asc' },
        },
      },
    });

    /*
     * For a waiting sign-up, the children the club already has under the same
     * name. That is how a parent signing up for a child the club entered by
     * hand shows up — and approving would create the child a second time.
     */
    const withMatches = await Promise.all(
      requests.map(async (request) => ({
        ...request,
        children: await Promise.all(
          request.children.map(async (child) => {
            if (request.status !== 'PENDING') return { ...child, matches: [] };
            const twins = await findTwinsInOtherFamilies({
              id: '',
              parentId: request.userId,
              firstName: child.firstName,
              lastName: child.lastName,
            });
            const matches = await prisma.child.findMany({
              where: { id: { in: twins.map((t) => t.id) } },
              select: {
                id: true,
                firstName: true,
                lastName: true,
                grade: true,
                parent: { select: { id: true, fullName: true, phone: true, secondaryPhone: true } },
                enrollments: {
                  where: { status: { in: ['ACTIVE', 'PENDING'] } },
                  select: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
                },
              },
            });
            return { ...child, matches };
          })
        ),
      }))
    );

    res.json(
      serialize({
        requests: withMatches,
        pending: await prisma.registrationRequest.count({ where: { status: 'PENDING' } }),
      })
    );
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/registrations/:id/approve — create the children, open the door
// ---------------------------------------------------------------------------
adminRegistrationsRouter.post(
  '/registrations/:id/approve',
  asyncHandler(async (req, res) => {
    const result = await approveRegistration(req.params.id, req.user!.id);
    res.json(result);
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/registrations/:id/decline
// ---------------------------------------------------------------------------
adminRegistrationsRouter.post(
  '/registrations/:id/decline',
  asyncHandler(async (req, res) => {
    // The reason travels to the family in the message, so it is optional but
    // worth asking for: a family told only "no" rings the club to ask why.
    const body = z.object({ reason: z.string().trim().max(300).optional() }).parse(req.body ?? {});
    await declineRegistration(req.params.id, req.user!.id, body.reason || null);
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/registrations/:id/link — the sign-up is a second parent of a
// family the club already has: their number joins that family as its second
// login, instead of the child being created a second time.
// ---------------------------------------------------------------------------
adminRegistrationsRouter.post(
  '/registrations/:id/link',
  asyncHandler(async (req, res) => {
    const body = z.object({ familyId: z.string() }).parse(req.body);
    res.json(await linkRegistrationToFamily(req.params.id, body.familyId));
  })
);
