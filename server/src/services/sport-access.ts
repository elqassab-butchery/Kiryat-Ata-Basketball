import type { Role } from '@prisma/client';
import { rawPrisma } from '../prisma';

/*
 * Which sports an account belongs to.
 *
 * Only the super admin moves between sports. Everyone else is held to their
 * own: a sport admin or coach to their sport (and any team they coach), a
 * player to their own team's sport, a parent to the sports their children
 * play (or the one they signed up in). Logging in at another sport's address
 * is refused at the login screen, and a session that lands there anyway is
 * pinned back (see middleware/auth.ts) — another sport's site would only
 * show them an empty club.
 *
 * An account the club has placed nowhere yet (no sport, no team) is left
 * free rather than locked out.
 */

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; sports: string[] | null }>();

/// null = every sport (the super admin, or an account not placed anywhere yet).
export async function allowedSports(user: { id: string; role: Role; sportId?: string | null }): Promise<string[] | null> {
  if (user.role === 'ADMIN' && !user.sportId) return null;

  const hit = cache.get(user.id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.sports;

  const sports = new Set<string>();
  if (user.sportId) sports.add(user.sportId);

  const live = { status: { not: 'CANCELLED' as const } };
  if (user.role === 'COACH' || user.role === 'ADMIN') {
    const groups = await rawPrisma.group.findMany({ where: { coaches: { some: { id: user.id } } }, select: { season: { select: { sportId: true } } } });
    groups.forEach((g) => sports.add(g.season.sportId));
  } else if (user.role === 'PLAYER') {
    const account = await rawPrisma.user.findUnique({
      where: { id: user.id },
      select: { playerChild: { select: { enrollments: { where: live, select: { season: { select: { sportId: true } } } } } } },
    });
    account?.playerChild?.enrollments.forEach((e) => sports.add(e.season.sportId));
  } else {
    const [kids, request] = await Promise.all([
      rawPrisma.enrollment.findMany({ where: { ...live, child: { parentId: user.id, deletedAt: null } }, select: { season: { select: { sportId: true } } } }),
      rawPrisma.registrationRequest.findUnique({ where: { userId: user.id }, select: { sportId: true } }),
    ]);
    kids.forEach((e) => sports.add(e.season.sportId));
    if (request?.sportId) sports.add(request.sportId);
  }

  const result = sports.size > 0 ? [...sports] : null;
  cache.set(user.id, { at: Date.now(), sports: result });
  return result;
}

/// The sport an account should be in: the one asked for when it is theirs, else their first.
export async function sportFor(user: { id: string; role: Role; sportId?: string | null }, requested: string | null): Promise<string | null> {
  const allowed = await allowedSports(user);
  if (!allowed) return requested;
  if (requested && allowed.includes(requested)) return requested;
  return allowed[0];
}
