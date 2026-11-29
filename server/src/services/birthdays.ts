import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';

/**
 * Children whose birthday is today, regardless of birth year. Prisma has no
 * "match month/day" filter, so this loads every active child with a known
 * birthdate (a small set for a club this size) and compares in JS.
 */
export async function getBirthdaysToday(where: Prisma.ChildWhereInput = {}) {
  const children = await prisma.child.findMany({
    where: { ...where, isActive: true, deletedAt: null, birthDate: { not: null } },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      birthDate: true,
      grade: true,
      enrollments: {
        where: { status: { in: ['ACTIVE', 'PENDING'] } },
        select: { group: { select: { id: true, nameAr: true, nameHe: true, color: true } } },
      },
    },
  });

  const today = new Date();
  return children
    .filter((c) => c.birthDate!.getMonth() === today.getMonth() && c.birthDate!.getDate() === today.getDate())
    .map((c) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      grade: c.grade,
      turningAge: today.getFullYear() - c.birthDate!.getFullYear(),
      groups: c.enrollments.map((e) => e.group).filter((g): g is NonNullable<typeof g> => Boolean(g)),
    }));
}
