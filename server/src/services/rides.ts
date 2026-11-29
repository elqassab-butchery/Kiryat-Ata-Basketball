import { ApiError } from '../lib/http';
import { rawPrisma } from '../prisma';
import { ON_THE_TEAM } from './enrolment';

/**
 * One away game's ride, the whole team split by answer: in the ride, coming
 * on their own, not answered yet. The same list the admin and the team's
 * coach see — a coach needs the headcount and the phones to chase.
 */
export async function rideList(eventId: string) {
  const event = await rawPrisma.event.findUnique({
    where: { id: eventId },
    include: { group: { select: { id: true, nameHe: true, nameAr: true, color: true } } },
  });
  if (!event) throw ApiError.notFound('event_not_found');

  const [roster, rides] = await Promise.all([
    rawPrisma.enrollment.findMany({
      where: { groupId: event.groupId, ...ON_THE_TEAM },
      orderBy: [{ child: { firstName: 'asc' } }],
      select: {
        child: { select: { id: true, firstName: true, lastName: true, medicalNotes: true, parent: { select: { fullName: true, phone: true } } } },
      },
    }),
    rawPrisma.rideSignup.findMany({ where: { eventId: event.id }, select: { childId: true, choice: true, notes: true } }),
  ]);
  const byChild = new Map(rides.map((r) => [r.childId, r]));
  const kids = roster.map(({ child }) => ({ ...child, choice: byChild.get(child.id)?.choice ?? null, notes: byChild.get(child.id)?.notes ?? null }));

  return {
    event,
    inRide: kids.filter((k) => k.choice === 'RIDE'),
    self: kids.filter((k) => k.choice === 'SELF'),
    noAnswer: kids.filter((k) => !k.choice),
  };
}

/**
 * Sets (or, with null, clears) one child's answer for an away game's ride.
 * The parent answers for their own child; the admin and the team's coach can
 * change any answer on the team — a family that changed its mind by phone.
 */
export async function setRideChoice(eventId: string, childId: string, choice: 'RIDE' | 'SELF' | null, notes?: string | null) {
  const event = await rawPrisma.event.findUnique({ where: { id: eventId }, select: { id: true, type: true, groupId: true } });
  if (!event) throw ApiError.notFound('event_not_found');
  if (event.type !== 'AWAY_GAME') throw ApiError.badRequest('ride_only_for_away_games');

  const onTeam = await rawPrisma.enrollment.findFirst({ where: { childId, groupId: event.groupId, ...ON_THE_TEAM }, select: { id: true } });
  if (!onTeam) throw ApiError.forbidden('child_not_in_group');

  if (choice === null) {
    await rawPrisma.rideSignup.deleteMany({ where: { eventId, childId } });
    return null;
  }
  return rawPrisma.rideSignup.upsert({
    where: { eventId_childId: { eventId, childId } },
    create: { eventId, childId, choice, notes: notes ?? null },
    update: { choice, ...(notes !== undefined ? { notes } : {}) },
  });
}
