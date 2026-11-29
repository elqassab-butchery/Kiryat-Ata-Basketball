import type { Locale } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { announcementMessage, eventMessage, scheduleChangeMessage } from './messages';
import { enqueueWhatsApp } from './outbox';
import type { SendMessageInput } from './whatsapp';

/**
 * The message body minus its first two lines (club name and heading), which a
 * Twilio template supplies itself. What is left is the substitution for the
 * template's second variable.
 */
/**
 * Refuses to send the same thing twice.
 *
 * Every one of these can be triggered from two places — the checkbox when the
 * record is created, and the notify button on the list afterwards — and nothing
 * was checking, so a second press quietly messaged every family again. The club
 * pays per message, so this is a conflict rather than a silent no-op: the admin
 * should be told it already went out, and when.
 *
 * `force` is for the case where the first attempt genuinely failed and the send
 * has to be repeated on purpose.
 */
function assertNotAlreadyNotified(notifiedAt: Date | null, force: boolean): void {
  if (notifiedAt && !force) {
    throw ApiError.conflict('already_notified', { notifiedAt });
  }
}

function detailLines(body: string): string {
  return body.split(String.fromCharCode(10)).slice(2).join(' ').trim();
}

/// Every parent with an active child in a group, deduped by parent.
async function parentsOfGroup(groupId: string) {
  const enrollments = await prisma.enrollment.findMany({
    where: { groupId, status: { in: ['ACTIVE', 'PENDING'] }, child: { isActive: true, deletedAt: null } },
    select: { child: { select: { parent: { select: { id: true, phone: true, locale: true, isActive: true } } } } },
  });

  const byId = new Map<string, { id: string; phone: string; locale: Locale }>();
  for (const enrollment of enrollments) {
    const parent = enrollment.child.parent;
    if (parent.isActive) byId.set(parent.id, { id: parent.id, phone: parent.phone, locale: parent.locale });
  }
  return [...byId.values()];
}

async function allActiveParents() {
  const users = await prisma.user.findMany({
    where: { role: 'PARENT', isActive: true },
    select: { id: true, phone: true, locale: true },
  });
  return users;
}

/**
 * Notifies a group about a practice change.
 */
export async function notifyScheduleChange(
  scheduleChangeId: string,
  options: { force?: boolean } = {}
): Promise<{ queued: number }> {
  const change = await prisma.scheduleChange.findUnique({
    where: { id: scheduleChangeId },
    include: { group: true },
  });

  if (!change) return { queued: 0 };
  assertNotAlreadyNotified(change.notifiedAt, Boolean(options.force));

  const parents = await parentsOfGroup(change.groupId);

  const messages: SendMessageInput[] = parents.map((parent) => {
    const groupName = change.group.nameHe;
    const body = scheduleChangeMessage(
      {
        type: change.type,
        groupName: change.group.nameHe,
        originalDate: change.originalDate,
        newDate: change.newDate,
        newStartTime: change.newStartTime,
        newEndTime: change.newEndTime,
        newLocation: change.newLocationHe,
        reason: change.reasonHe,
      }
    );

    return {
      to: parent.phone,
      userId: parent.id,
      template: 'schedule_change',
      body,
      contentSid: env.TWILIO_SCHEDULE_TEMPLATE_SID || undefined,
      // {{1}} group name, {{2}} the change itself. Keep this in step with the
      // template body approved in the Twilio console.
      contentVariables: env.TWILIO_SCHEDULE_TEMPLATE_SID
        ? { '1': groupName, '2': detailLines(body) }
        : undefined,
    };
  });

  // Queued rather than sent: see outbox.ts. notifiedAt marks that the club has
  // dispatched this change, which is what the admin screen is asking about —
  // the outbox is responsible for the rest.
  const queued = await enqueueWhatsApp(messages);
  await prisma.scheduleChange.update({ where: { id: scheduleChangeId }, data: { notifiedAt: new Date() } });
  return { queued };
}

export async function notifyEvent(
  eventId: string,
  options: { force?: boolean } = {}
): Promise<{ queued: number }> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: { group: true } });
  if (!event) return { queued: 0 };
  assertNotAlreadyNotified(event.notifiedAt, Boolean(options.force));

  const parents = await parentsOfGroup(event.groupId);

  const messages: SendMessageInput[] = parents.map((parent) => {
    const groupName = event.group.nameHe;
    const body = eventMessage(
      {
        type: event.type,
        groupName,
        opponent: event.opponentHe,
        date: event.date,
        time: event.time,
        location: event.locationHe,
        rideTime: event.rideTime,
        rideLocation: event.rideLocationHe,
      }
    );

    return {
      to: parent.phone,
      userId: parent.id,
      template: 'event',
      body,
      contentSid: env.TWILIO_EVENT_TEMPLATE_SID || undefined,
      // {{1}} group name, {{2}} the game itself.
      contentVariables: env.TWILIO_EVENT_TEMPLATE_SID ? { '1': groupName, '2': detailLines(body) } : undefined,
    };
  });

  const queued = await enqueueWhatsApp(messages);
  await prisma.event.update({ where: { id: eventId }, data: { notifiedAt: new Date() } });
  return { queued };
}

export async function notifyAnnouncement(
  announcementId: string,
  options: { force?: boolean } = {}
): Promise<{ queued: number }> {
  const announcement = await prisma.announcement.findUnique({ where: { id: announcementId } });
  if (!announcement) return { queued: 0 };
  assertNotAlreadyNotified(announcement.notifiedAt, Boolean(options.force));

  const recipients =
    announcement.audience === 'GROUP' && announcement.groupId
      ? await parentsOfGroup(announcement.groupId)
      : await allActiveParents();

  const messages: SendMessageInput[] = recipients.map((parent) => {
    const title = announcement.titleHe;
    const text = announcement.bodyHe;

    return {
      to: parent.phone,
      userId: parent.id,
      template: 'announcement',
      body: announcementMessage(title, text),
      contentSid: env.TWILIO_ANNOUNCEMENT_TEMPLATE_SID || undefined,
      // {{1}} title, {{2}} body.
      contentVariables: env.TWILIO_ANNOUNCEMENT_TEMPLATE_SID ? { '1': title, '2': text } : undefined,
    };
  });

  const queued = await enqueueWhatsApp(messages);
  await prisma.announcement.update({ where: { id: announcementId }, data: { notifiedAt: new Date() } });
  return { queued };
}
