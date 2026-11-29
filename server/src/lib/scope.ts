import type { Prisma } from '@prisma/client';

/**
 * The children a family still has.
 *
 * A removed child keeps their row — that is what makes the deletion
 * reversible and keeps the club's books intact — so scoping by parentId
 * alone hands a family back everyone they have ever had. On the money
 * screens that is not a cosmetic slip: a mother with one son was shown a
 * bill for 4,500 made of his 2,000 and 2,500 belonging to a duplicate record
 * the club had already deleted.
 *
 * The admin's finance tab has always filtered this way; this is the same rule
 * on the family's side of the same data.
 */
export function ownChildren(parentId: string, childId?: string): Prisma.ChildWhereInput {
  return {
    parentId,
    deletedAt: null,
    ...(childId ? { id: childId } : {}),
  };
}
