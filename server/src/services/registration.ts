import type { Gender, Grade, Locale } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { formatLocalPhone, normalizeMobile } from '../lib/phone';
import { currentSportId } from '../lib/sport-context';
import { createSubscriptionForChild } from './subscriptions';
import { foldName } from './duplicates';
import { sendWhatsApp } from './whatsapp';
import { alertAdmins } from './admin-alerts';
import {
  asTemplateVariable,
  registrationDecidedMessage,
  registrationReceivedMessage,
  registrationAlertMessage,
} from './messages';

/**
 * Families signing themselves up, and the club deciding.
 *
 * Until this existed, any phone number that passed an OTP became a parent of
 * the club on the spot and nobody was told — the roster could grow without
 * anyone choosing to grow it. Now a sign-up creates the account and a request
 * beside it, and the account stays shut until an admin opens it.
 *
 * The children on a request are deliberately not Child rows yet. A declined
 * request should leave nothing behind, and a roster that quietly contains
 * children nobody admitted is the thing this was built to prevent.
 */

export interface RequestedChild {
  firstName: string;
  lastName: string;
  birthDate?: string | null;
  gender: Gender;
  grade: Grade;
  preferredGroupId?: string | null;
  /// Optional: the number this child would sign in with.
  playerPhone?: string | null;
}

export interface NewRegistration {
  fullName: string;
  phone: string;
  email?: string | null;
  locale: Locale;
  children: RequestedChild[];
  note?: string | null;
  /// Direct marketing from the association, per channel (sign-up checkboxes).
  marketingWhatsapp?: boolean;
  marketingEmail?: boolean;
}

/// A family with more children than this has almost certainly mistyped
/// something, and the cost of being wrong is a phone call.
const MAX_CHILDREN_PER_REQUEST = 8;

/**
 * Creates the pending account and its request, in one transaction.
 *
 * Both or neither: an account with no request is a family invisible to the
 * admin and permanently stuck at the waiting screen, which is worse than a
 * sign-up that failed and can be retried.
 */
export async function createRegistration(input: NewRegistration) {
  if (input.children.length === 0) throw ApiError.badRequest('registration_needs_a_child');
  if (input.children.length > MAX_CHILDREN_PER_REQUEST) {
    throw ApiError.badRequest('too_many_children', { max: MAX_CHILDREN_PER_REQUEST });
  }

  // A team that does not exist, or belongs to no live season, is not a
  // preference worth storing — and a stale id from a cached form would
  // otherwise fail the whole sign-up on a foreign key.
  const askedFor = input.children.map((c) => c.preferredGroupId).filter((id): id is string => Boolean(id));
  const realGroups = new Set(
    askedFor.length === 0
      ? []
      : (await prisma.group.findMany({ where: { id: { in: askedFor } }, select: { id: true } })).map((g) => g.id)
  );

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        phone: input.phone,
        fullName: input.fullName,
        email: input.email || null,
        locale: input.locale,
        role: 'PARENT',
        approval: 'PENDING',
        marketingWhatsapp: Boolean(input.marketingWhatsapp),
        marketingEmail: Boolean(input.marketingEmail),
        marketingConsentAt: new Date(),
      },
    });

    await tx.registrationRequest.create({
      data: {
        userId: created.id,
        note: input.note || null,
        children: {
          create: input.children.map((child) => ({
            firstName: child.firstName,
            lastName: child.lastName,
            birthDate: child.birthDate ? new Date(child.birthDate) : null,
            gender: child.gender,
            grade: child.grade,
            // Normalised now so the admin reviews the same number that will
            // become the login, and a malformed one is refused at sign-up
            // rather than at approval, when the family has gone.
            playerPhone: child.playerPhone ? normalizeMobile(child.playerPhone) : null,
            preferredGroupId:
              child.preferredGroupId && realGroups.has(child.preferredGroupId) ? child.preferredGroupId : null,
          })),
        },
      },
    });

    return created;
  });

  // Neither of these may fail the sign-up: the request is already safely
  // stored, and the admin screen is the system of record, not the alert.
  void tellTheFamily(user, input.children.length).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[registration] could not acknowledge a sign-up', err);
  });
  void tellTheClub(user.fullName, user.phone, input.children.length).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[registration] could not alert the club to a sign-up', err);
  });

  return user;
}

async function tellTheFamily(
  user: { id: string; phone: string; fullName: string; locale: Locale },
  childCount: number
): Promise<void> {
  const body = registrationReceivedMessage(user.fullName, childCount);

  /*
   * Through the general template, because the club is speaking first.
   *
   * A family that has just signed up has never messaged the club, so Meta's
   * 24-hour service window is shut and a free-form message is refused with
   * 63016 — which is exactly what happened to the first real sign-up. The
   * approved "direct" template carries arbitrary text in {{1}}, so it is the
   * one that can say something nobody wrote a template for.
   */
  await sendWhatsApp({
    to: user.phone,
    userId: user.id,
    template: 'registration_received',
    body,
    contentSid: env.TWILIO_DIRECT_TEMPLATE_SID || undefined,
    contentVariables: env.TWILIO_DIRECT_TEMPLATE_SID ? { '1': asTemplateVariable(body) } : undefined,
  });
}

/// Emails the admins of the sport the family signed up under, and the super admin.
async function tellTheClub(fullName: string, phone: string, childCount: number): Promise<void> {
  const sportId = currentSportId();
  const sport = sportId ? await prisma.sport.findUnique({ where: { id: sportId }, select: { nameHe: true } }) : null;
  const label = `${fullName} (${formatLocalPhone(phone)})`;

  await alertAdmins({
    body: registrationAlertMessage(label, childCount, sport?.nameHe),
    template: 'registration_alert',
    sportId,
    buttonPath: '/admin',
  });
}

/**
 * Lets the family in: their children become real, and the door opens.
 *
 * They go onto the team the family asked for, with the subscription and its
 * instalment schedule, exactly as if an admin had entered them by hand.
 *
 * This used to enrol them PENDING and create nothing else, on the reasoning
 * that a place on a team is a separate decision. That was wrong in practice:
 * the admin has just made that decision by pressing approve, and a child
 * with no subscription owes nothing, so the family simply did not appear in
 * the finance screen at all. Nobody was going to notice two children who
 * were silently free.
 */
export async function approveRegistration(requestId: string, adminId: string) {
  const request = await prisma.registrationRequest.findUnique({
    where: { id: requestId },
    include: { children: true, user: { select: { id: true, phone: true, fullName: true, locale: true } } },
  });
  if (!request) throw ApiError.notFound('registration_not_found');
  if (request.status !== 'PENDING') throw ApiError.badRequest('registration_already_decided');

  const season = await prisma.season.findFirst({ where: { isActive: true }, select: { id: true } });

  /// Children whose requested number was already somebody's login. Reported
  /// back so the admin is told rather than left to notice.
  const skippedLogins: string[] = [];

  /// Children placed on a team, done after the transaction because creating
  /// a subscription opens one of its own.
  const toPlace: { childId: string; groupId: string }[] = [];

  /*
   * Which children get a login of their own, decided before anything is
   * written.
   *
   * This used to be tried inside the transaction and caught when it failed,
   * on the idea that a taken number should not block the approval. In
   * Postgres it does anyway: one failed statement aborts the whole
   * transaction, so the catch only hid the cause and the approval failed.
   * That is what stopped every family who typed their own number as their
   * child's — the number is already their login. Their own number is now
   * simply not a second login, and any other number already in use is
   * skipped and reported.
   */
  const loginFor = new Map<string, string>();
  for (const requested of request.children) {
    if (!requested.playerPhone || requested.playerPhone === request.user.phone) continue;
    const taken = await prisma.user.findFirst({
      where: { OR: [{ phone: requested.playerPhone }, { secondaryPhone: requested.playerPhone }] },
      select: { id: true },
    });
    if (taken) skippedLogins.push(`${requested.firstName} ${requested.lastName}`.trim());
    else loginFor.set(requested.id, requested.playerPhone);
  }

  await prisma.$transaction(async (tx) => {
    for (const requested of request.children) {
      const child = await tx.child.create({
        data: {
          parentId: request.userId,
          firstName: requested.firstName,
          lastName: requested.lastName,
          birthDate: requested.birthDate,
          gender: requested.gender,
          grade: requested.grade,
        },
      });

      // The child's own login, if the family asked for one and it is free —
      // checked above, before the transaction.
      const playerPhone = loginFor.get(requested.id);
      if (playerPhone) {
        await tx.user.create({
          data: {
            phone: playerPhone,
            fullName: `${requested.firstName} ${requested.lastName}`.trim(),
            role: 'PLAYER',
            approval: 'APPROVED',
            approvedAt: new Date(),
            playerChildId: child.id,
            locale: 'he',
          },
        });
      }

      if (requested.preferredGroupId && season) {
        toPlace.push({ childId: child.id, groupId: requested.preferredGroupId });
      }
    }

    await tx.user.update({
      where: { id: request.userId },
      data: { approval: 'APPROVED', approvedAt: new Date() },
    });

    await tx.registrationRequest.update({
      where: { id: requestId },
      data: { status: 'APPROVED', reviewedById: adminId, reviewedAt: new Date() },
    });
  });

  /*
   * Onto the team, with the money.
   *
   * createSubscriptionForChild sets the enrolment ACTIVE and opens the
   * subscription and its instalments in one step — the same call the admin's
   * own "add a family" uses, so an approved family is indistinguishable from
   * a typed-in one. Outside the transaction above because it runs one of its
   * own, and per child so a single failure costs one placement rather than
   * the whole approval.
   */
  const notPlaced: string[] = [];
  for (const placement of toPlace) {
    try {
      await createSubscriptionForChild({ ...placement, seasonId: season!.id, plan: 'INSTALLMENTS' });
    } catch (err) {
      const child = request.children.find((c) => c.preferredGroupId === placement.groupId);
      notPlaced.push(`${child?.firstName ?? ''} ${child?.lastName ?? ''}`.trim() || placement.childId);
      // eslint-disable-next-line no-console
      console.error('[registration] approved but could not place a child on their team', err);
    }
  }

  void notifyDecision(request.user, true, null).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[registration] could not tell a family they were approved', err);
  });

  return { childrenCreated: request.children.length, skippedLogins, notPlaced };
}

/**
 * Lets a sign-up in as a second number on a family the club already has.
 *
 * Parents were signing up for a child who was already on the roster — the
 * club had entered the family by hand under the other parent's number.
 * Approving would have created the child a second time, beside the copy with
 * the team, the attendance and the subscription. Instead the new number goes
 * onto that family as its second login, so either parent reaches the same
 * children, and the empty sign-up account is removed.
 *
 * Children on the sign-up that the family does not already have are added to
 * it, and placed on the team they asked for, exactly as an approval would.
 */
export async function linkRegistrationToFamily(requestId: string, familyId: string) {
  const request = await prisma.registrationRequest.findUnique({
    where: { id: requestId },
    include: { children: true, user: { select: { id: true, phone: true, fullName: true, locale: true } } },
  });
  if (!request) throw ApiError.notFound('registration_not_found');
  if (request.status !== 'PENDING') throw ApiError.badRequest('registration_already_decided');

  const family = await prisma.user.findFirst({
    where: { id: familyId, deletedAt: null },
    select: {
      id: true,
      fullName: true,
      phone: true,
      secondaryPhone: true,
      locale: true,
      children: { where: { deletedAt: null }, select: { firstName: true, lastName: true } },
    },
  });
  if (!family || family.id === request.userId) throw ApiError.notFound('user_not_found');

  // A family has room for two numbers. A second one already set belongs to
  // somebody, and replacing it would lock them out without anyone noticing.
  if (family.secondaryPhone && family.secondaryPhone !== request.user.phone) {
    throw ApiError.conflict('family_has_second_phone', { phone: family.secondaryPhone });
  }

  const known = new Set(family.children.map((c) => `${foldName(c.firstName)}|${foldName(c.lastName)}`));
  const newChildren = request.children.filter((c) => !known.has(`${foldName(c.firstName)}|${foldName(c.lastName)}`));

  const season = await prisma.season.findFirst({ where: { isActive: true }, select: { id: true } });
  const toPlace: { childId: string; groupId: string; name: string }[] = [];

  await prisma.$transaction(async (tx) => {
    // The messages already sent to this number stay readable under the family.
    await tx.notificationLog.updateMany({ where: { userId: request.userId }, data: { userId: family.id } });
    // Takes the request and its children with it (cascade), and frees the
    // number to become the family's second login.
    await tx.user.delete({ where: { id: request.userId } });
    await tx.user.update({ where: { id: family.id }, data: { secondaryPhone: request.user.phone } });

    for (const requested of newChildren) {
      const child = await tx.child.create({
        data: {
          parentId: family.id,
          firstName: requested.firstName,
          lastName: requested.lastName,
          birthDate: requested.birthDate,
          gender: requested.gender,
          grade: requested.grade,
        },
      });
      if (requested.preferredGroupId && season) {
        toPlace.push({ childId: child.id, groupId: requested.preferredGroupId, name: `${requested.firstName} ${requested.lastName}`.trim() });
      }
    }
  });

  const notPlaced: string[] = [];
  for (const placement of toPlace) {
    try {
      await createSubscriptionForChild({ childId: placement.childId, groupId: placement.groupId, seasonId: season!.id, plan: 'INSTALLMENTS' });
    } catch (err) {
      notPlaced.push(placement.name);
      // eslint-disable-next-line no-console
      console.error('[registration] linked but could not place a child on their team', err);
    }
  }

  // Told they are in, on the number they signed up with — which now opens
  // the family's account.
  void notifyDecision({ ...request.user, id: family.id }, true, null).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[registration] could not tell a linked parent they were approved', err);
  });

  return { familyName: family.fullName, childrenAdded: newChildren.length, notPlaced };
}

/**
 * Turns a family away.
 *
 * The account stays, marked DECLINED, rather than being deleted. A number
 * that was turned down once must not be able to sign up again as though
 * nothing had happened, and whoever picks up the phone afterwards needs to be
 * able to see what was decided and why.
 */
export async function declineRegistration(requestId: string, adminId: string, reason: string | null) {
  const request = await prisma.registrationRequest.findUnique({
    where: { id: requestId },
    include: { user: { select: { id: true, phone: true, fullName: true, locale: true } } },
  });
  if (!request) throw ApiError.notFound('registration_not_found');
  if (request.status !== 'PENDING') throw ApiError.badRequest('registration_already_decided');

  await prisma.$transaction([
    prisma.user.update({ where: { id: request.userId }, data: { approval: 'DECLINED' } }),
    prisma.registrationRequest.update({
      where: { id: requestId },
      data: { status: 'DECLINED', reviewNote: reason, reviewedById: adminId, reviewedAt: new Date() },
    }),
  ]);

  void notifyDecision(request.user, false, reason).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[registration] could not tell a family they were declined', err);
  });
}

async function notifyDecision(
  user: { id: string; phone: string; fullName: string; locale: Locale },
  approved: boolean,
  reason: string | null
): Promise<void> {
  const body = registrationDecidedMessage(user.fullName, approved, reason);

  // Same shut window as the acknowledgement above: the club is speaking
  // first, so this travels as a template too.
  await sendWhatsApp({
    to: user.phone,
    userId: user.id,
    template: approved ? 'registration_approved' : 'registration_declined',
    body,
    contentSid: env.TWILIO_DIRECT_TEMPLATE_SID || undefined,
    contentVariables: env.TWILIO_DIRECT_TEMPLATE_SID ? { '1': asTemplateVariable(body) } : undefined,
  });
}
