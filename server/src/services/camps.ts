import type { Camp, CampRegistration, CampRegistrationStatus } from '@prisma/client';
import { rawPrisma } from '../prisma';
import { round2, toNumber } from '../lib/serialize';
import { withoutSport } from '../lib/sport-context';
import { formatDate, formatMoney, CLUB_NAME } from './messages';
import { ON_THE_TEAM } from './enrolment';
import { enqueueWhatsApp } from './outbox';

/*
 * Holiday camps (מחנה פסח, מחנה קיץ, ...).
 *
 * A camp with no sport is the whole club's — every sport's families see it,
 * and every sport's admin can follow its registrations, but only the super
 * admin edits it. A sport's own camp belongs to that sport's admin.
 *
 * Every camp is *for* someone: the children on a team (of its sport, or of
 * any sport for a club-wide camp) in the grades it takes. Those families are
 * invited, and each child then stands in one of three places — signed up,
 * "not this time", or no answer yet — which is what the admin screen shows.
 */

/// The sign-ups that hold a place (and are billed).
export const HOLDS_A_PLACE: CampRegistrationStatus[] = ['PENDING', 'CONFIRMED'];

export function holdsPlace(status: CampRegistrationStatus): boolean {
  return HOLDS_A_PLACE.includes(status);
}

/// Who may touch a camp: the super admin always; a sport admin their own
/// sport's camps, and (to read and handle registrations) the club-wide ones.
export function campAccess(user: { sportId?: string | null } | undefined, camp: { sportId: string | null }, edit = false): boolean {
  if (!user) return false;
  if (!user.sportId) return true; // super admin
  if (camp.sportId === user.sportId) return true;
  return !edit && camp.sportId === null;
}

/// Head-count and money for one camp, from its registrations.
export function campSummary(camp: Camp, registrations: Pick<CampRegistration, 'status' | 'price' | 'paidAmount'>[]) {
  const live = registrations.filter((r) => holdsPlace(r.status));
  const billed = live.reduce((sum, r) => sum + toNumber(r.price), 0);
  const collected = live.reduce((sum, r) => sum + toNumber(r.paidAmount), 0);
  return {
    registered: live.length,
    confirmed: live.filter((r) => r.status === 'CONFIRMED').length,
    pending: live.filter((r) => r.status === 'PENDING').length,
    declined: registrations.filter((r) => r.status === 'DECLINED').length,
    unpaid: live.filter((r) => toNumber(r.paidAmount) < toNumber(r.price)).length,
    spotsLeft: Math.max(0, camp.capacity - live.length),
    billed: round2(billed),
    collected: round2(collected),
    outstanding: round2(Math.max(0, billed - collected)),
  };
}

/// The children a camp is for, with their family.
export async function campAudience(camp: Pick<Camp, 'sportId' | 'grades'>) {
  return withoutSport(() =>
    rawPrisma.child.findMany({
      where: {
        deletedAt: null,
        isActive: true,
        ...(camp.grades.length ? { grade: { in: camp.grades } } : {}),
        enrollments: { some: { ...ON_THE_TEAM, group: { isActive: true }, season: { isActive: true, ...(camp.sportId ? { sportId: camp.sportId } : {}) } } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      select: {
        id: true,
        firstName: true,
        lastName: true,
        grade: true,
        gender: true,
        medicalNotes: true,
        parent: { select: { id: true, fullName: true, phone: true, email: true, sportId: true, deletedAt: true } },
        enrollments: {
          where: { ...ON_THE_TEAM, season: { isActive: true } },
          select: { group: { select: { nameHe: true, nameAr: true, color: true } }, season: { select: { sportId: true } } },
        },
      },
    })
  );
}

/// Where every invited child stands: signed up, not this time, or no answer.
export async function campInvitationStats(camp: Camp) {
  const [audience, regs] = await Promise.all([
    campAudience(camp),
    rawPrisma.campRegistration.findMany({ where: { campId: camp.id }, select: { childId: true, status: true } }),
  ]);
  const byChild = new Map(regs.map((r) => [r.childId, r.status]));
  let registered = 0;
  let declined = 0;
  for (const child of audience) {
    const status = byChild.get(child.id);
    if (status && holdsPlace(status)) registered += 1;
    else if (status === 'DECLINED') declined += 1;
  }
  return { invited: audience.length, invitedRegistered: registered, invitedDeclined: declined, noAnswer: audience.length - registered - declined };
}

/**
 * Sends the camp's invitation to every family it is for that has not
 * answered yet — one message a family, naming their children. Families who
 * signed up or said no are not asked again.
 */
export async function inviteToCamp(campId: string): Promise<{ families: number; children: number }> {
  const camp = await rawPrisma.camp.findUnique({ where: { id: campId } });
  if (!camp) return { families: 0, children: 0 };

  const [audience, answered] = await Promise.all([
    campAudience(camp),
    rawPrisma.campRegistration.findMany({ where: { campId, status: { in: ['PENDING', 'CONFIRMED', 'DECLINED'] } }, select: { childId: true } }),
  ]);
  const done = new Set(answered.map((a) => a.childId));

  const families = new Map<string, { parent: (typeof audience)[number]['parent']; names: string[] }>();
  for (const child of audience) {
    if (done.has(child.id) || child.parent.deletedAt) continue;
    const family = families.get(child.parent.id) ?? { parent: child.parent, names: [] };
    family.names.push(child.firstName);
    families.set(child.parent.id, family);
  }

  const when = `${formatDate(camp.startDate)} – ${formatDate(camp.endDate)}, ${camp.dailyStart}–${camp.dailyEnd}`;
  const price = formatMoney(toNumber(camp.price), 'ILS');
  const discount = toNumber(camp.siblingDiscount);

  const messages = [...families.values()].map(({ parent, names }) => ({
    to: parent.phone,
    userId: parent.id,
    template: 'camp_invite',
    body: [
      CLUB_NAME,
      `הזמנה: ${camp.nameHe}`,
      '',
      `${names.join(' ו')} ${names.length > 1 ? 'מוזמנים' : 'מוזמן/ת'} ל${camp.nameHe}!`,
      `📅 ${when}`,
      `📍 ${camp.locationHe}`,
      `💰 ${price}${discount > 0 ? ` (הנחת אחים: ${formatMoney(discount, 'ILS')} לכל ילד נוסף)` : ''}`,
      camp.descriptionHe ? `\n${camp.descriptionHe}` : '',
      '',
      'להרשמה, או כדי לומר שלא הפעם: אזור אישי ← מחנות.',
    ]
      .filter((line, i, all) => line !== '' || all[i - 1] !== '')
      .join('\n'),
  }));

  await enqueueWhatsApp(messages);
  await rawPrisma.camp.update({ where: { id: campId }, data: { invitedAt: new Date() } });
  return { families: messages.length, children: [...families.values()].reduce((sum, f) => sum + f.names.length, 0) };
}
