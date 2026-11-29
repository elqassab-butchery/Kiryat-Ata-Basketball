import type { QueryClient } from '@tanstack/react-query';

/**
 * Where a person's details are cached.
 *
 * A child's name is not shown in one place — it is on the player card, the
 * coach's roster, the attendance sheet, the finance table, the ride list and
 * the parent's own screens. Each of those is its own cached query, so renaming
 * a child in the admin screen used to leave the old name standing everywhere
 * else for as long as the tab was open. To an admin that reads as the club
 * having gained a second child: the new name in one list, the old one in the
 * next.
 *
 * Listing the keys here rather than at each call site is what keeps them in
 * step — a screen that caches people adds its key once, and every write that
 * touches a person picks it up.
 */
const PERSON_KEYS = [
  // Admin — the directory, the money, and the screens that name children
  'admin-parents',
  'admin-parent-search',
  'admin-parent-phone-search',
  'admin-children',
  'admin-linkable-children',
  'admin-staff',
  'admin-groups',
  'admin-subscriptions',
  'admin-payments',
  'admin-events',
  'admin-event-rides',
  'admin-changes',
  'admin-stats',
  'admin-stats-seasons',
  'admin-notifications',
  // Attendance — the roster inside a session, and the tallies over it
  'attendance-session',
  'attendance-history',
  'attendance-schedule',
  'attendance-summary',
  // Coach
  'coach-teams',
  'birthdays-today',
  // Player cards, public-ish but signed-in only
  'players',
  'player',
  // The family's own screens, for an account that is both
  'children',
  'dashboard',
  'schedule',
  'subscriptions',
  'installments',
  'payments',
  'payment-summary',
  'forms',
] as const;

/**
 * Marks every cached view of a person stale after a write that changed one:
 * a rename, a team move, a new child, a delete or a restore.
 *
 * Deliberately blunt. The alternative — each call site naming the three or
 * four keys its author happened to think of — is what let a renamed child keep
 * their old name on the player card and the attendance sheet.
 */
export function invalidatePeople(queryClient: QueryClient): void {
  for (const key of PERSON_KEYS) void queryClient.invalidateQueries({ queryKey: [key] });
}
