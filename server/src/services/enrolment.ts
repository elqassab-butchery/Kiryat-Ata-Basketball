import type { Prisma } from '@prisma/client';

/**
 * What counts as a child being on a team.
 *
 * The status alone is not enough, and every place that forgot the second half
 * of this was wrong in the same direction: a child the club removed keeps
 * their enrolment row, so counting by status alone counts people who are no
 * longer there.
 *
 * It was not a cosmetic error. The same count decides whether a team is full
 * — so a team could refuse a new child on behalf of one who had left — and
 * whether a team may be deleted, which is how deleting a test team appeared
 * to succeed and silently archived it instead, held open by a single child
 * who had already been deleted.
 *
 * Soft-deleted rather than removed on purpose: an enrolment carries the
 * child's attendance and their subscription, and those have to survive the
 * child leaving. So the filter lives here, once, and the counts ask for it.
 */
export const ON_THE_TEAM: Prisma.EnrollmentWhereInput = {
  status: { in: ['ACTIVE', 'PENDING'] },
  child: { deletedAt: null },
};
