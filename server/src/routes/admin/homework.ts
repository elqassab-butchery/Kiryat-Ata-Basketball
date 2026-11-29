import { staffHomeworkRouter } from '../../services/homework';

/// Homework for any team in the admin's sport. The sport scoping in prisma.ts
/// already keeps another sport's teams out of reach.
export const adminHomeworkRouter = staffHomeworkRouter({
  groupsWhere: () => ({}),
  assertGroup: async () => {},
});
