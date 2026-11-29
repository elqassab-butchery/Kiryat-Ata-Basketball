import type { Role } from '@prisma/client';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';

/**
 * Who may sign in.
 *
 * Nobody is ever suspended. The club used to switch accounts off, and every
 * one of them turned out to be a real family locked out of their own
 * payments — so there is no "disabled" state any more.
 *
 * Deletion is the one thing that still matters, and only for staff: removing
 * a coach or an admin has to revoke their access. A deleted parent is simply
 * let back in, and the account restored, because a family that turns up to
 * log in is by definition still a family of the club. Their children stay as
 * they were — a child removed on purpose is not brought back by a login.
 */
export async function admitUser(user: { id: string; role: Role; deletedAt: Date | null }): Promise<void> {
  if (!user.deletedAt) return;
  if (user.role !== 'PARENT') throw ApiError.forbidden('account_disabled');

  await prisma.user.update({ where: { id: user.id }, data: { deletedAt: null, isActive: true } });
}

/// A phone can sit on more than one account — as one family's primary number
/// and a deleted duplicate's secondary one. The live account always wins.
export const liveAccountFirst = { deletedAt: { sort: 'asc', nulls: 'first' } } as const;
