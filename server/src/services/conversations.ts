import type { Locale } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { asTemplateVariable, directMessage } from './messages';
import { sendWhatsApp } from './whatsapp';

/**
 * Two-way WhatsApp conversations.
 *
 * A conversation is not a stored entity — it is every logged message sharing a
 * phone number, which is why NotificationLog.toPhone holds the family's number
 * in both directions. That keeps one source of truth for what a family has been
 * told, automated sends included, and means an admin opening a thread sees the
 * payment reminder immediately above the reply it provoked.
 */

/**
 * Meta reopens free-form messaging for this long after each message a customer
 * sends, then shuts it again. Inside the window a reply can say anything and
 * costs nothing; outside it, only an approved template will go.
 */
export const SERVICE_WINDOW_HOURS = 24;

/// Login codes are noise in a conversation, and their bodies are stored
/// redacted anyway.
const HIDDEN_TEMPLATES = ['otp'];

/// Outbound templates that mean a person wrote this, not the system. A thread
/// the club started has no inbound message yet, and would otherwise be
/// invisible in the inbox the moment after it was sent.
const CONVERSATION_TEMPLATES = ['reply', 'direct'];

export interface ServiceWindow {
  open: boolean;
  /// When free-form replies stop being possible. Null once they already have.
  expiresAt: Date | null;
  lastInboundAt: Date | null;
}

function windowFrom(lastInboundAt: Date | null): ServiceWindow {
  if (!lastInboundAt) return { open: false, expiresAt: null, lastInboundAt: null };

  const expiresAt = new Date(lastInboundAt.getTime() + SERVICE_WINDOW_HOURS * 60 * 60 * 1000);
  const open = expiresAt.getTime() > Date.now();

  return { open, expiresAt: open ? expiresAt : null, lastInboundAt };
}

export async function serviceWindowFor(phone: string): Promise<ServiceWindow> {
  const last = await prisma.notificationLog.findFirst({
    where: { channel: 'WHATSAPP', toPhone: phone, direction: 'INBOUND' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });

  return windowFrom(last?.createdAt ?? null);
}

export interface ConversationSummary {
  phone: string;
  user: { id: string; fullName: string; locale: Locale } | null;
  children: string[];
  lastMessage: {
    body: string;
    direction: 'INBOUND' | 'OUTBOUND';
    template: string;
    createdAt: Date;
    hasMedia: boolean;
  } | null;
  unread: number;
  window: ServiceWindow;
}

/**
 * The inbox.
 *
 * A number appears once a person has been involved: the family wrote in, or an
 * admin wrote to them. A family that has only ever received automated messages
 * is not a conversation, and listing every such number would bury the handful
 * actually waiting on someone.
 */
export async function listConversations(
  options: { page: number; pageSize: number } = { page: 1, pageSize: 50 }
) {
  const empty = { items: [] as ConversationSummary[], total: 0, page: options.page, pageSize: options.pageSize };

  const conversational = await prisma.notificationLog.groupBy({
    by: ['toPhone'],
    where: {
      channel: 'WHATSAPP',
      OR: [{ direction: 'INBOUND' }, { template: { in: CONVERSATION_TEMPLATES } }],
    },
    _max: { createdAt: true },
  });

  if (conversational.length === 0) return empty;

  const phones = conversational.map((row) => row.toPhone);

  // Ordered by the last activity in either direction, so a thread the club has
  // just answered does not jump behind one nobody has touched.
  const activity = await prisma.notificationLog.groupBy({
    by: ['toPhone'],
    where: { channel: 'WHATSAPP', toPhone: { in: phones }, template: { notIn: HIDDEN_TEMPLATES } },
    _max: { createdAt: true },
  });

  const ordered = activity
    .filter((row) => row._max.createdAt)
    .sort((a, b) => b._max.createdAt!.getTime() - a._max.createdAt!.getTime());

  const total = ordered.length;
  const pageRows = ordered.slice((options.page - 1) * options.pageSize, options.page * options.pageSize);

  if (pageRows.length === 0) return { ...empty, total };

  const pagePhones = pageRows.map((row) => row.toPhone);

  const [lastMessages, unreadCounts, users, lastInbound] = await Promise.all([
    // One row per conversation, matched on the exact timestamp the grouping
    // already found — cheaper than a query per thread.
    prisma.notificationLog.findMany({
      where: { OR: pageRows.map((row) => ({ toPhone: row.toPhone, createdAt: row._max.createdAt! })) },
      select: { toPhone: true, body: true, direction: true, template: true, createdAt: true, mediaUrl: true },
    }),
    prisma.notificationLog.groupBy({
      by: ['toPhone'],
      where: { channel: 'WHATSAPP', toPhone: { in: pagePhones }, direction: 'INBOUND', readAt: null },
      _count: { _all: true },
    }),
    prisma.user.findMany({
      where: { OR: [{ phone: { in: pagePhones } }, { secondaryPhone: { in: pagePhones } }] },
      select: {
        id: true,
        phone: true,
        secondaryPhone: true,
        fullName: true,
        locale: true,
        children: {
          where: { isActive: true, deletedAt: null },
          select: { firstName: true, lastName: true },
        },
      },
    }),
    prisma.notificationLog.groupBy({
      by: ['toPhone'],
      where: { channel: 'WHATSAPP', toPhone: { in: pagePhones }, direction: 'INBOUND' },
      _max: { createdAt: true },
    }),
  ]);

  const lastByPhone = new Map(lastMessages.map((row) => [row.toPhone, row]));
  const unreadByPhone = new Map(unreadCounts.map((row) => [row.toPhone, row._count._all]));
  const inboundByPhone = new Map(lastInbound.map((row) => [row.toPhone, row._max.createdAt]));

  // A family reachable on two numbers is one user under either of them.
  const userByPhone = new Map<string, (typeof users)[number]>();
  for (const user of users) {
    userByPhone.set(user.phone, user);
    if (user.secondaryPhone) userByPhone.set(user.secondaryPhone, user);
  }

  const items: ConversationSummary[] = pagePhones.map((phone) => {
    const last = lastByPhone.get(phone);
    const user = userByPhone.get(phone);

    return {
      phone,
      user: user ? { id: user.id, fullName: user.fullName, locale: user.locale } : null,
      children: user ? user.children.map((child) => `${child.firstName} ${child.lastName}`) : [],
      lastMessage: last
        ? {
            body: last.body,
            direction: last.direction,
            template: last.template,
            createdAt: last.createdAt,
            hasMedia: Boolean(last.mediaUrl),
          }
        : null,
      unread: unreadByPhone.get(phone) ?? 0,
      window: windowFrom(inboundByPhone.get(phone) ?? null),
    };
  });

  return { items, total, page: options.page, pageSize: options.pageSize };
}

/// One thread, oldest first — the order a conversation reads in.
export async function getThread(phone: string, limit = 200) {
  const [messages, window, user] = await Promise.all([
    prisma.notificationLog.findMany({
      where: { channel: 'WHATSAPP', toPhone: phone, template: { notIn: HIDDEN_TEMPLATES } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        body: true,
        direction: true,
        template: true,
        status: true,
        error: true,
        mediaUrl: true,
        mediaType: true,
        readAt: true,
        createdAt: true,
      },
    }),
    serviceWindowFor(phone),
    prisma.user.findFirst({
      where: { OR: [{ phone }, { secondaryPhone: phone }] },
      select: {
        id: true,
        fullName: true,
        locale: true,
        email: true,
        children: {
          where: { isActive: true, deletedAt: null },
          select: { id: true, firstName: true, lastName: true },
        },
      },
    }),
  ]);

  // mediaUrl is a Twilio API URL that needs the account credentials to fetch,
  // so it must never reach the browser — handing it out would be a standing
  // link to a family's photo that merely looks unauthenticated. Attachments are
  // served through a proxy keyed on the message id instead.
  const sanitised = messages
    .reverse()
    .map(({ mediaUrl, ...rest }) => ({ ...rest, hasMedia: Boolean(mediaUrl) }));

  return { phone, user, window, messages: sanitised };
}

/// Clears the unread badge for a thread. Returns how many rows it touched.
export async function markThreadRead(phone: string): Promise<number> {
  const { count } = await prisma.notificationLog.updateMany({
    where: { channel: 'WHATSAPP', toPhone: phone, direction: 'INBOUND', readAt: null },
    data: { readAt: new Date() },
  });

  return count;
}

/**
 * A human reply, typed in the admin panel.
 *
 * Refuses rather than failing silently when the window has shut: Twilio would
 * reject it with error 63016 anyway, and an admin who believes they answered a
 * parent is worse off than one who is told they cannot.
 */
export async function sendReply(phone: string, text: string) {
  const window = await serviceWindowFor(phone);

  if (!window.open) {
    throw ApiError.badRequest('service_window_closed', {
      lastInboundAt: window.lastInboundAt,
      hint: 'send_reopen',
    });
  }

  const user = await prisma.user.findFirst({
    where: { OR: [{ phone }, { secondaryPhone: phone }] },
    select: { id: true },
  });

  // Free-form deliberately: inside the window no template is needed, which is
  // the whole reason a typed reply is possible at all.
  const result = await sendWhatsApp({
    to: phone,
    body: text,
    template: 'reply',
    userId: user?.id ?? null,
  });

  if (!result.ok) throw ApiError.badRequest('reply_failed', { error: result.error });

  // Answering a thread is the clearest possible signal it has been read.
  await markThreadRead(phone);

  return result;
}

/**
 * A message the club starts, carried by the general-purpose template.
 *
 * Two situations need this and they are really one: an admin writing to a
 * family who has not messaged in, and an admin answering one whose reply window
 * has already shut. Either way Meta carries only an approved template, so the
 * typed text rides in as its variable.
 *
 * Worth knowing: this does not reopen free-form messaging. Only a message from
 * the parent does that. So a club-initiated conversation always goes template
 * out, parent replies, then free-form both ways.
 *
 * Sent immediately rather than queued — an admin is watching, and one message
 * is not a fan-out.
 */
export async function sendDirect(phone: string, text: string) {
  const user = await prisma.user.findFirst({
    where: { OR: [{ phone }, { secondaryPhone: phone }] },
    select: { id: true },
  });

  const result = await sendWhatsApp({
    to: phone,
    body: directMessage(text),
    template: 'direct',
    userId: user?.id ?? null,
    contentSid: env.TWILIO_DIRECT_TEMPLATE_SID || undefined,
    // {{1}} the message itself.
    contentVariables: env.TWILIO_DIRECT_TEMPLATE_SID ? { '1': asTemplateVariable(text) } : undefined,
  });

  if (!result.ok) throw ApiError.badRequest('direct_failed', { error: result.error });

  return result;
}

/**
 * Fetches an inbound attachment from Twilio.
 *
 * Twilio's media URLs sit behind the account credentials, so the browser cannot
 * load one directly. The admin route streams the bytes through instead.
 */
export async function fetchInboundMedia(messageId: string): Promise<{ body: Buffer; contentType: string }> {
  const message = await prisma.notificationLog.findUnique({
    where: { id: messageId },
    select: { mediaUrl: true, mediaType: true, direction: true },
  });

  if (!message?.mediaUrl || message.direction !== 'INBOUND') throw ApiError.notFound('media_not_found');
  if (!env.twilioEnabled) throw ApiError.badRequest('twilio_not_configured');

  const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64');
  const response = await fetch(message.mediaUrl, { headers: { Authorization: `Basic ${auth}` } });

  if (!response.ok) throw ApiError.badRequest('media_fetch_failed', { status: response.status });

  return {
    body: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get('content-type') ?? message.mediaType ?? 'application/octet-stream',
  };
}
