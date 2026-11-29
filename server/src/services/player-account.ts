import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { normalizeMobile } from '../lib/phone';

/**
 * A child's own login.
 *
 * Players wanted to see when they train without going through a parent's
 * phone, so a child can be given a number of their own. It is a separate
 * account, not a second way into the family's: it sees practices, games, the
 * child's own attendance and their own player card, and no money at all.
 *
 * Only an admin sets this. A phone number is a login credential, and handing
 * one out is the club's decision — a parent typing the wrong digits would be
 * giving a stranger a seat inside the club.
 */

/// Kept in step with the child's name, so the club's lists do not fill up with
/// accounts called after whoever they were when the number was added.
function playerName(child: { firstName: string; lastName: string }): string {
  return `${child.firstName} ${child.lastName}`.trim();
}

/**
 * Sets, changes or removes the login on a child.
 *
 * Passing null removes it, and removes the account with it — there is no
 * reason to keep a login nobody can reach and nobody owns.
 */
export async function setPlayerPhone(childId: string, rawPhone: string | null): Promise<void> {
  const child = await prisma.child.findUnique({
    where: { id: childId },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      parentId: true,
      playerAccount: { select: { id: true, phone: true } },
    },
  });
  if (!child) throw ApiError.notFound('child_not_found');

  if (!rawPhone) {
    if (child.playerAccount) await prisma.user.delete({ where: { id: child.playerAccount.id } });
    return;
  }

  let phone: string;
  try {
    phone = normalizeMobile(rawPhone);
  } catch {
    throw ApiError.badRequest('invalid_phone');
  }

  // Every number in the system is a login, so a collision is not a detail to
  // resolve quietly: two people would be reaching for the same account.
  const taken = await prisma.user.findFirst({
    where: {
      OR: [{ phone }, { secondaryPhone: phone }],
      NOT: child.playerAccount ? { id: child.playerAccount.id } : undefined,
    },
    select: { id: true, fullName: true, role: true },
  });
  if (taken) throw ApiError.badRequest('phone_already_in_use', { name: taken.fullName, role: taken.role });

  if (child.playerAccount) {
    await prisma.user.update({
      where: { id: child.playerAccount.id },
      data: { phone, fullName: playerName(child) },
    });
    return;
  }

  // Approved on creation: an admin typing the number IS the approval, and a
  // player sent to a waiting screen nobody is watching would never get in.
  await prisma.user.create({
    data: {
      phone,
      fullName: playerName(child),
      role: 'PLAYER',
      approval: 'APPROVED',
      approvedAt: new Date(),
      playerChildId: child.id,
      locale: 'he',
    },
  });
}

/// The child behind a player's login. Throws rather than returning null: a
/// PLAYER account with no child is a broken row, not an empty result.
export async function playerChildId(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { playerChildId: true } });
  if (!user?.playerChildId) throw ApiError.forbidden('not_a_player_account');
  return user.playerChildId;
}
