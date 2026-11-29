import type { Grade, Gender, Season } from '@prisma/client';
import { ON_THE_TEAM } from './enrolment';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';

/// The season everything defaults to. Exactly one season carries isActive.
export async function getActiveSeason(): Promise<Season | null> {
  return prisma.season.findFirst({ where: { isActive: true }, orderBy: { startDate: 'desc' } });
}

export async function requireActiveSeason(): Promise<Season> {
  const season = await getActiveSeason();
  if (!season) throw ApiError.badRequest('no_active_season');
  return season;
}

/**
 * Suggests the groups a child fits: the grade must be listed on the group and
 * the gender must match (a MIXED group takes everyone).
 */
export async function suggestGroupsForChild(params: {
  grade: Grade;
  gender: Gender;
  seasonId: string;
}) {
  const groups = await prisma.group.findMany({
    where: {
      seasonId: params.seasonId,
      isActive: true,
      grades: { has: params.grade },
      OR: [{ gender: 'MIXED' }, { gender: params.gender === 'MALE' ? 'MALE' : 'FEMALE' }],
    },
    orderBy: [{ sortOrder: 'asc' }],
    include: {
      practices: { where: { isActive: true }, orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
      pricePlan: true,
      _count: { select: { enrollments: { where: ON_THE_TEAM } } },
    },
  });

  // A suggestion is a team the child is not on yet; its league page belongs
  // to the families already there.
  return groups.map(({ leagueUrl: _leagueUrl, ...group }) => ({
    ...group,
    enrolledCount: group._count.enrollments,
    spotsLeft: Math.max(0, group.capacity - group._count.enrollments),
    isFull: group._count.enrollments >= group.capacity,
  }));
}

/// Throws when a group has no room left, so two parents cannot race past capacity.
export async function assertGroupHasCapacity(groupId: string): Promise<void> {
  const group = await prisma.group.findUnique({
    where: { id: groupId },
    include: { _count: { select: { enrollments: { where: ON_THE_TEAM } } } },
  });

  if (!group) throw ApiError.notFound('group_not_found');
  if (!group.isActive) throw ApiError.badRequest('group_inactive');
  if (group._count.enrollments >= group.capacity) throw ApiError.conflict('group_full');
}
