import type { NextFunction, Request, Response } from 'express';
import type { Approval, Role } from '@prisma/client';
import { ApiError } from '../lib/http';
import { verifyAccessToken } from '../lib/tokens';
import { prisma } from '../prisma';
import { env } from '../env';
import { normalizePhone } from '../lib/phone';
import { currentSport } from '../lib/sport-context';
import { defaultSportId, isKnownSport } from '../services/sports';
import { sportFor } from '../services/sport-access';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /// `approval` is read from the database on every request rather than
      /// carried in the token: an admin approving a family has to take effect
      /// now, not whenever their access token next expires.
      user?: {
        id: string;
        role: Role;
        phone: string;
        approval?: Approval;
        /// The account's own sport. For staff, the only one they may manage;
        /// null on an ADMIN means the super admin.
        sportId?: string | null;
      };
      /// Set by requireAuth once it has checked the account against the
      /// database. Not set by optionalAuth, which trusts the token alone.
      authVerified?: boolean;
    }
  }
}

/// Bearer header only. A cookie fallback was never set by the server, and
/// honouring one would open the API to cross-site request forgery.
function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

/**
 * Rejects the request unless a valid access token is present — and the account
 * behind it still stands as the token describes it.
 *
 * The token alone is not enough: it lives for up to ACCESS_TOKEN_TTL, and in
 * that window a demoted or removed admin kept full admin rights (enough to
 * restore themselves), and a guardian whose phone the admin had taken off the
 * family kept reading the children's records. So the role comes from the
 * database on every request, removed staff are refused, and the phone the
 * session logged in with must still belong to the account.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  // This runs at the router mount and again inside most routers, which is
  // deliberate: a router that carries its own guard cannot be mounted
  // unprotected by mistake. Checking twice gives the same answer at the cost
  // of a second database round trip, so the first answer is kept.
  if (req.authVerified) return next();

  const token = extractToken(req);
  if (!token) return next(ApiError.unauthorized('missing_token'));

  let payload: ReturnType<typeof verifyAccessToken>;
  try {
    payload = verifyAccessToken(token);
  } catch {
    return next(ApiError.unauthorized('invalid_token'));
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { role: true, phone: true, secondaryPhone: true, deletedAt: true, approval: true, sportId: true },
    });
    const phoneStillTheirs = user && (user.phone === payload.phone || user.secondaryPhone === payload.phone);
    if (!user || !phoneStillTheirs || (user.deletedAt && user.role !== 'PARENT')) {
      return next(ApiError.unauthorized('invalid_token'));
    }

    req.user = { id: payload.sub, role: user.role, phone: payload.phone, approval: user.approval, sportId: user.sportId };
    req.authVerified = true;
    await pinSport(payload.sub, user.role, user.sportId);
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Holds the request to the sport this account may work in.
 *
 * A sport admin or coach is pinned to their own sport whatever the client
 * asked for — that is the permission, not the picker. The super admin (an
 * ADMIN with no sport) and families work in whichever sport the client chose,
 * a family falling back to the sport they signed up under.
 */
async function pinSport(userId: string, role: Role, ownSportId: string | null): Promise<void> {
  const ctx = currentSport();
  if (!ctx) return;

  const staff = role === 'ADMIN' || role === 'COACH';
  ctx.staff = staff;

  if (staff && ownSportId) {
    ctx.sportId = ownSportId;
    return;
  }
  if (!ctx.explicit || !(await isKnownSport(ctx.sportId))) {
    ctx.sportId = ownSportId ?? ctx.sportId ?? (await defaultSportId());
  }
  // Families and players too are held to their own sports: another sport's
  // site has nothing of theirs on it (see services/sport-access.ts).
  if (!(role === 'ADMIN' && !ownSportId)) {
    ctx.sportId = await sportFor({ id: userId, role, sportId: ownSportId }, ctx.sportId);
  }
}

/// True for the admin who may move between every sport.
export function isSuperAdmin(user: { role: Role; sportId?: string | null } | undefined): boolean {
  return Boolean(user && user.role === 'ADMIN' && !user.sportId);
}

/// Attaches the user when a token is present but never rejects.
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (token) {
    try {
      const payload = verifyAccessToken(token);
      req.user = { id: payload.sub, role: payload.role, phone: payload.phone };
    } catch {
      /* ignore — treated as anonymous */
    }
  }
  next();
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden('insufficient_role'));
    next();
  };
}

/**
 * Everything behind the club's front door.
 *
 * A family that signed itself up holds a real account from the moment it
 * registers — they passed the code, and they need somewhere to land — but
 * until the club says yes that somewhere is a waiting screen and nothing
 * else. Applied at the router mounts rather than inside requireAuth, because
 * the session endpoint has to keep answering: it is what tells the waiting
 * screen that it is still waiting.
 */
export function requireApproved(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.approval === 'APPROVED') return next();

  next(
    req.user.approval === 'DECLINED'
      ? ApiError.forbidden('registration_declined')
      : ApiError.forbidden('registration_pending')
  );
}

/**
 * Keeps a player's login out of the family's half of the app.
 *
 * Most of it would come back empty anyway — those routes scope by parentId
 * and a player has no children — but "empty" is an accident of the query, not
 * a rule. A child must not be able to reach their family's money by any
 * route, including one written later by someone who did not think about it.
 */
export const denyPlayers = requireRole('PARENT', 'COACH', 'ADMIN');

/**
 * The one account that runs the system, as opposed to the club.
 *
 * A few controls are about the installation rather than the basketball:
 * taking a copy of the whole database, proving email works, firing the
 * nightly summary by hand. The club's other admins have no use for them and
 * one of them hands out every family's details in a single file, so they are
 * not simply hidden in the UI — they are refused here as well. Hiding a
 * button is a tidiness measure, never a permission.
 *
 * Identified by ADMIN_PHONE, which is already the account the seed creates
 * and the club's own number for the person who set this up.
 */
export function requireOwner(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role !== 'ADMIN' || !isOwnerPhone(req.user.phone)) {
    return next(ApiError.forbidden('owner_only'));
  }
  next();
}

/// True when this is the number ADMIN_PHONE names, however it was typed.
export function isOwnerPhone(phone: string): boolean {
  try {
    return normalizePhone(phone) === normalizePhone(env.ADMIN_PHONE);
  } catch {
    return false;
  }
}

export const requireAdmin = requireRole('ADMIN');
/// A player's own area. Staff are not sent here; they have their own.
export const requirePlayer = requireRole('PLAYER');
/// An admin can also hold a coaching assignment (e.g. running one team
/// themselves), so the coach views stay open to both roles.
export const requireCoach = requireRole('COACH', 'ADMIN');

/**
 * Confirms the signed-in parent actually owns the child in the route, so one
 * parent can never read another family data by guessing an id. Admins pass through.
 */
export async function assertChildAccess(req: Request, childId: string): Promise<void> {
  if (!req.user) throw ApiError.unauthorized();
  if (req.user.role === 'ADMIN') return;

  // A child the club removed is gone for the family too — no reading it, no
  // forms or ride sign-ups filed against it.
  const child = await prisma.child.findFirst({ where: { id: childId, deletedAt: null }, select: { parentId: true } });
  if (!child) throw ApiError.notFound('child_not_found');
  if (child.parentId !== req.user.id) throw ApiError.forbidden('not_your_child');
}
