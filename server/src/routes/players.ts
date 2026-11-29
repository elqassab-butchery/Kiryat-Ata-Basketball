/**
 * The player card — כרטיס שחקן.
 *
 * One card per child: name, team, date of birth, portrait, and the video clips
 * the staff have attached. Nothing here is public. A parent sees their own
 * children, a coach sees the players on the teams they are assigned to, and an
 * admin sees everyone — these are minors, so the roster is never exposed to an
 * anonymous visitor.
 *
 * Uploading is staff-only (admin, or the coach of a team the child plays for).
 * Parents read.
 */

import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { ageFrom } from '../lib/age';
import { serialize } from '../lib/serialize';
import { requireAuth } from '../middleware/auth';
import { env } from '../env';
import { setPlayerPhone } from '../services/player-account';
import {
  belongsToPlayer,
  createUploadTicket,
  deliveryUrl,
  destroyAsset,
  verifyUploadResult,
  videoThumbnail,
  type ResourceType,
} from '../services/cloudinary';

export const playersRouter = Router();
playersRouter.use(requireAuth);

type Caller = { id: string; role: string };

/// Which children this account is allowed to open at all.
function visibilityFilter(user: Caller): Prisma.ChildWhereInput {
  // A removed child keeps their card and clips in the database but disappears
  // from every roster, for staff and family alike.
  if (user.role === 'ADMIN') return { deletedAt: null };
  if (user.role === 'COACH') {
    return { deletedAt: null, enrollments: { some: { group: { coaches: { some: { id: user.id } } } } } };
  }
  return { deletedAt: null, parentId: user.id };
}

/**
 * Which children this account may *edit*.
 *
 * Deliberately narrower than the view filter: a parent can see their child's
 * card but not add to it, so this returns a filter that matches nothing for
 * them rather than falling through to `parentId`.
 */
function manageFilter(user: Caller): Prisma.ChildWhereInput | null {
  if (user.role === 'ADMIN') return { deletedAt: null };
  if (user.role === 'COACH') {
    return { deletedAt: null, enrollments: { some: { group: { coaches: { some: { id: user.id } } } } } };
  }
  return null;
}

async function assertCanView(user: Caller, childId: string): Promise<void> {
  const child = await prisma.child.findFirst({
    where: { id: childId, ...visibilityFilter(user) },
    select: { id: true },
  });
  if (!child) throw ApiError.notFound('child_not_found');
}

async function assertCanManage(user: Caller, childId: string): Promise<void> {
  const filter = manageFilter(user);
  if (!filter) throw ApiError.forbidden('insufficient_role');

  const child = await prisma.child.findFirst({ where: { id: childId, ...filter }, select: { id: true } });
  if (!child) throw ApiError.forbidden('not_your_team');
}

const teamSelect = { id: true, nameAr: true, nameHe: true, color: true } as const;

// ---------------------------------------------------------------------------
// GET /api/players — every card this account may open, newest team first.
// ---------------------------------------------------------------------------
playersRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const query = z.object({ groupId: z.string().optional(), q: z.string().max(80).optional() }).parse(req.query);

    /*
     * Every filter is ANDed onto who this account may see, never merged into
     * it. A coach's visibility *is* an `enrollments` condition, so setting
     * `where.enrollments` for the team filter used to replace it outright — and
     * any coach could list any team's children by passing its id.
     */
    const conditions: Prisma.ChildWhereInput[] = [{ isActive: true }, visibilityFilter(user)];

    if (query.groupId) {
      conditions.push({ enrollments: { some: { groupId: query.groupId, status: { in: ['ACTIVE', 'PENDING'] } } } });
    }
    if (query.q) {
      // Two words means "first last" — match each part against either column so
      // "איתי כהן" and "כהן איתי" both find the same player.
      const parts = query.q.trim().split(/\s+/).slice(0, 3);
      for (const part of parts) {
        conditions.push({
          OR: [
            { firstName: { contains: part, mode: 'insensitive' as const } },
            { lastName: { contains: part, mode: 'insensitive' as const } },
          ],
        });
      }
    }

    const where: Prisma.ChildWhereInput = { AND: conditions };

    const children = await prisma.child.findMany({
      where,
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        birthDate: true,
        grade: true,
        gender: true,
        photoUrl: true,
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          select: { group: { select: teamSelect } },
        },
        _count: { select: { media: true } },
      },
    });

    const canManage = manageFilter(user) !== null;

    res.json(
      serialize({
        canManage,
        uploadsEnabled: env.cloudinaryEnabled,
        players: children.map((child) => ({
          id: child.id,
          firstName: child.firstName,
          lastName: child.lastName,
          birthDate: child.birthDate,
          age: ageFrom(child.birthDate),
          grade: child.grade,
          gender: child.gender,
          photoUrl: child.photoUrl,
          teams: child.enrollments.map((e) => e.group),
          mediaCount: child._count.media,
        })),
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/players/:childId — one full card.
// ---------------------------------------------------------------------------
playersRouter.get(
  '/:childId',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const { childId } = z.object({ childId: z.string() }).parse(req.params);
    await assertCanView(user, childId);

    const child = await prisma.child.findUnique({
      where: { id: childId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        birthDate: true,
        grade: true,
        gender: true,
        photoUrl: true,
        parentId: true,
        // id too: an admin who spots a misspelt guardian on the card can
        // correct it there, which needs something to address the edit to.
        parent: { select: { id: true, fullName: true, phone: true } },
        playerAccount: { select: { phone: true } },
        enrollments: {
          where: { status: { in: ['ACTIVE', 'PENDING'] } },
          select: { group: { select: { ...teamSelect, coachName: true } } },
        },
        media: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            kind: true,
            url: true,
            thumbnailUrl: true,
            title: true,
            durationSec: true,
            bytes: true,
            width: true,
            height: true,
            createdAt: true,
            uploadedBy: { select: { fullName: true } },
          },
        },
      },
    });
    if (!child) throw ApiError.notFound('child_not_found');

    let canManage = true;
    try {
      await assertCanManage(user, childId);
    } catch {
      canManage = false;
    }

    // The child's own login number: the family and the club set it, so they
    // see it. A coach does not — it is a credential, not a contact detail.
    const canEditPhone = canEditPlayerPhone(user, child.parentId);

    res.json(
      serialize({
        canManage,
        canEditPhone,
        uploadsEnabled: env.cloudinaryEnabled,
        player: {
          id: child.id,
          firstName: child.firstName,
          lastName: child.lastName,
          birthDate: child.birthDate,
          age: ageFrom(child.birthDate),
          grade: child.grade,
          gender: child.gender,
          photoUrl: child.photoUrl,
          teams: child.enrollments.map((e) => e.group),
          // A coach needs to reach the family; a parent already knows their own
          // number, so this is only filled in for staff.
          parent: canManage ? child.parent : null,
          playerPhone: canEditPhone ? (child.playerAccount?.phone ?? null) : undefined,
          media: child.media,
        },
      })
    );
  })
);

/// The child's own parent, or an admin. Not a coach: handing out a login is
/// the family's or the club's call.
function canEditPlayerPhone(user: Caller, parentId: string): boolean {
  return user.role === 'ADMIN' || user.id === parentId;
}

// ---------------------------------------------------------------------------
// PUT /api/players/:childId/phone — set, change or remove the number the child
// signs in with, from the card.
//
// The same setPlayerPhone the family and admin forms use, so the same rules
// hold here: a number already belonging to an account is refused rather than
// taken over, and an empty one removes the login.
// ---------------------------------------------------------------------------
playersRouter.put(
  '/:childId/phone',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const { childId } = z.object({ childId: z.string() }).parse(req.params);
    const body = z
      .object({ phone: z.string().trim().max(20).nullable().or(z.literal('')) })
      .parse(req.body);

    const child = await prisma.child.findFirst({
      where: { id: childId, deletedAt: null },
      select: { parentId: true },
    });
    if (!child) throw ApiError.notFound('child_not_found');
    if (!canEditPlayerPhone(user, child.parentId)) throw ApiError.forbidden('forbidden');

    await setPlayerPhone(childId, body.phone || null);

    const account = await prisma.user.findFirst({ where: { playerChildId: childId }, select: { phone: true } });
    res.json({ playerPhone: account?.phone ?? null });
  })
);

// ---------------------------------------------------------------------------
// POST /api/players/:childId/media/sign — a signed ticket the browser uses to
// upload one file straight to Cloudinary.
// ---------------------------------------------------------------------------
playersRouter.post(
  '/:childId/media/sign',
  asyncHandler(async (req, res) => {
    const { childId } = z.object({ childId: z.string() }).parse(req.params);
    await assertCanManage(req.user!, childId);

    const body = z.object({ kind: z.enum(['PHOTO', 'VIDEO']) }).parse(req.body);
    const resourceType: ResourceType = body.kind === 'PHOTO' ? 'image' : 'video';

    res.json(createUploadTicket(childId, resourceType));
  })
);

// ---------------------------------------------------------------------------
// POST /api/players/:childId/media — record an upload that just completed.
//
// The upload result is verified against Cloudinary's own response signature
// before anything is stored, and the address it is served from is built here
// (deliveryUrl), so this endpoint cannot point a card at an arbitrary URL.
// ---------------------------------------------------------------------------
playersRouter.post(
  '/:childId/media',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const { childId } = z.object({ childId: z.string() }).parse(req.params);
    await assertCanManage(user, childId);

    const body = z
      .object({
        kind: z.enum(['PHOTO', 'VIDEO']),
        publicId: z.string().min(1),
        format: z.string().max(10).optional(),
        version: z.number().int().positive(),
        signature: z.string().min(1),
        title: z.string().max(120).optional(),
        durationSec: z.number().int().nonnegative().optional(),
        bytes: z.number().int().nonnegative().optional(),
        width: z.number().int().nonnegative().optional(),
        height: z.number().int().nonnegative().optional(),
      })
      .parse(req.body);

    if (!belongsToPlayer(body.publicId, childId)) throw ApiError.badRequest('upload_mismatch');
    if (!verifyUploadResult(body.publicId, body.version, body.signature)) {
      throw ApiError.badRequest('upload_unverified');
    }
    const url = deliveryUrl(body.kind === 'PHOTO' ? 'image' : 'video', body.publicId, body.version, body.format);

    const media = await prisma.playerMedia.create({
      data: {
        childId,
        kind: body.kind,
        url,
        publicId: body.publicId,
        thumbnailUrl: body.kind === 'VIDEO' ? videoThumbnail(body.publicId) : url,
        title: body.title?.trim() || null,
        durationSec: body.durationSec ? Math.round(body.durationSec) : null,
        bytes: body.bytes ?? null,
        width: body.width ?? null,
        height: body.height ?? null,
        uploadedById: user.id,
      },
      select: {
        id: true,
        kind: true,
        url: true,
        thumbnailUrl: true,
        title: true,
        durationSec: true,
        bytes: true,
        width: true,
        height: true,
        createdAt: true,
        uploadedBy: { select: { fullName: true } },
      },
    });

    // A new portrait becomes the card's face, and the one it replaces is deleted
    // from Cloudinary so the free quota is not spent on images nothing shows.
    if (body.kind === 'PHOTO') {
      const previous = await prisma.child.findUnique({
        where: { id: childId },
        select: { photoPublicId: true },
      });

      await prisma.child.update({
        where: { id: childId },
        data: { photoUrl: url, photoPublicId: body.publicId },
      });

      if (previous?.photoPublicId && previous.photoPublicId !== body.publicId) {
        const oldRow = await prisma.playerMedia.findFirst({
          where: { childId, publicId: previous.photoPublicId },
          select: { id: true },
        });
        if (oldRow) await prisma.playerMedia.delete({ where: { id: oldRow.id } });

        const removed = await destroyAsset(previous.photoPublicId, 'image');
        // eslint-disable-next-line no-console
        if (!removed) console.warn(`[cloudinary] could not delete replaced portrait ${previous.photoPublicId}`);
      }
    }

    res.status(201).json(serialize(media));
  })
);

// ---------------------------------------------------------------------------
// DELETE /api/players/:childId/media/:mediaId
// ---------------------------------------------------------------------------
/**
 * DELETE /api/players/:childId/photo — take the portrait off the card.
 *
 * Separate from deleting the media row, because the two can come apart: the
 * card reads child.photoUrl, and a portrait that arrived before the media
 * table existed, or whose row was removed, leaves a picture on the card with
 * nothing behind it to delete. This clears the column either way and takes
 * the row and the file with it when they are there.
 */
playersRouter.delete(
  '/:childId/photo',
  asyncHandler(async (req, res) => {
    const { childId } = z.object({ childId: z.string() }).parse(req.params);
    await assertCanManage(req.user!, childId);

    const child = await prisma.child.findUnique({
      where: { id: childId },
      select: { id: true, photoUrl: true, photoPublicId: true },
    });
    if (!child) throw ApiError.notFound('child_not_found');
    if (!child.photoUrl && !child.photoPublicId) throw ApiError.badRequest('no_photo');

    const media = await prisma.playerMedia.findFirst({
      where: { childId, kind: 'PHOTO', ...(child.photoPublicId ? { publicId: child.photoPublicId } : {}) },
      select: { id: true, publicId: true },
    });

    // Column and row together: a card pointing at a file that is about to
    // stop existing is worse than either one alone.
    await prisma.$transaction([
      prisma.child.update({ where: { id: childId }, data: { photoUrl: null, photoPublicId: null } }),
      ...(media ? [prisma.playerMedia.delete({ where: { id: media.id } })] : []),
    ]);

    const publicId = child.photoPublicId ?? media?.publicId ?? null;
    if (publicId && env.cloudinaryEnabled) {
      // Same caveat as deleting a clip: Cloudinary's edge can serve the old
      // URL for a while to anyone already holding the direct link.
      const removed = await destroyAsset(publicId, 'image');
      // eslint-disable-next-line no-console
      if (!removed) console.warn(`[cloudinary] could not delete ${publicId}`);
    }

    res.status(204).end();
  })
);

playersRouter.delete(
  '/:childId/media/:mediaId',
  asyncHandler(async (req, res) => {
    const { childId, mediaId } = z.object({ childId: z.string(), mediaId: z.string() }).parse(req.params);
    await assertCanManage(req.user!, childId);

    const media = await prisma.playerMedia.findFirst({
      where: { id: mediaId, childId },
      select: { id: true, kind: true, publicId: true },
    });
    if (!media) throw ApiError.notFound('media_not_found');

    await prisma.playerMedia.delete({ where: { id: media.id } });

    // Clearing the portrait alongside its row, so the card does not keep
    // pointing at a file that is about to stop existing.
    if (media.kind === 'PHOTO' && media.publicId) {
      await prisma.child.updateMany({
        where: { id: childId, photoPublicId: media.publicId },
        data: { photoUrl: null, photoPublicId: null },
      });
    }

    if (media.publicId && env.cloudinaryEnabled) {
      // Note: this removes the asset from the account, and it disappears from
      // the card at once, but Cloudinary's CDN can keep serving the old
      // delivery URL from an edge for a while. Anyone who was already handed
      // that direct link may still reach the file briefly after deletion —
      // purging the edge immediately is a paid Cloudinary feature.
      const removed = await destroyAsset(media.publicId, media.kind === 'PHOTO' ? 'image' : 'video');
      // The row is already gone either way — an orphaned file only costs quota,
      // whereas leaving the row would leave a broken tile on the card.
      // eslint-disable-next-line no-console
      if (!removed) console.warn(`[cloudinary] could not delete ${media.publicId}`);
    }

    res.status(204).end();
  })
);
