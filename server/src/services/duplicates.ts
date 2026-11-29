import { prisma } from '../prisma';
import { formatLocalPhone, isPlaceholderPhone } from '../lib/phone';
import { currentSportId } from '../lib/sport-context';
import { duplicateChildAlertMessage } from './messages';
import { alertAdmins } from './admin-alerts';

/**
 * Catches a child added twice.
 *
 * The roster was imported under stand-in guardians, so a parent who later adds
 * their own child from the family screen creates a second row beside the
 * imported one — and the team, the attendance and the subscription all stay on
 * the copy the parent cannot see. That happened with a child whose team was
 * set on one copy while the family looked at the other and saw none.
 *
 * The parent is not blocked or told: whose child sits in which family is not
 * theirs to see. The club is told, so an admin can link the existing child to
 * the family and remove the new copy.
 */

/// Names compared loosely: spacing, Hebrew vowel points and the geresh
/// variants a phone keyboard produces are ignored.
export function foldName(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\u0591-\u05C7]/g, '') // niqqud and cantillation
    .replace(/[\u05F3'`]/g, "'")
    .toLowerCase();
}

export async function findTwinsInOtherFamilies(child: {
  id: string;
  parentId: string;
  firstName: string;
  lastName: string;
}) {
  const first = foldName(child.firstName);
  const last = foldName(child.lastName);

  // Small enough to compare in memory, which is what lets the folding above
  // apply to both sides.
  const others = await prisma.child.findMany({
    where: { deletedAt: null, id: { not: child.id }, parentId: { not: child.parentId } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      parent: { select: { fullName: true, phone: true, lastLogin: true } },
    },
  });

  return others.filter((o) => foldName(o.firstName) === first && foldName(o.lastName) === last);
}

/// Checks a child a family just added, and tells the club if it looks like one
/// already on file. Never throws: the child is saved either way.
export async function alertIfDuplicateChild(child: { id: string; parentId: string; firstName: string; lastName: string }) {
  try {
    const twins = await findTwinsInOtherFamilies(child);
    if (twins.length === 0) return;

    const parent = await prisma.user.findUnique({
      where: { id: child.parentId },
      select: { fullName: true, phone: true, sportId: true },
    });

    const body = duplicateChildAlertMessage({
      childName: `${child.firstName} ${child.lastName}`,
      addedBy: parent ? `${parent.fullName} (${formatLocalPhone(parent.phone)})` : '—',
      existingFamilies: twins.map((t) =>
        isPlaceholderPhone(t.parent.phone) || !t.parent.lastLogin ? `${t.parent.fullName} (חשבון זמני)` : t.parent.fullName
      ),
    });

    await alertAdmins({
      body,
      template: 'duplicate_child_alert',
      sportId: currentSportId() ?? parent?.sportId ?? null,
      buttonPath: '/admin',
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[duplicates] could not check or report a possible duplicate child', err);
  }
}
