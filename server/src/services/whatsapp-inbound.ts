import type { NotificationStatus } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';
import { formatLocalPhone, normalizePhone } from '../lib/phone';
import { asTemplateVariable, autoReplyMessage, replyAlertMessage } from './messages';
import { sendWhatsApp } from './whatsapp';
import { sendEmail } from './email';

/**
 * Inbound WhatsApp messages and delivery receipts.
 *
 * The club's number is two-way: automated messages go out through it, and what
 * parents write back lands here. Every inbound message is stored in
 * NotificationLog next to whatever the club had sent that family, which is what
 * turns the log into a conversation the admin panel can show.
 *
 * Two things happen the moment a message arrives, and both matter because of
 * the same rule: Meta only allows a free-form reply within 24 hours of the
 * parent's message. Miss that and the conversation cannot be answered at all
 * without an approved template. So the parent gets an instant acknowledgement,
 * and the club gets told on a channel someone actually watches.
 */

/// One acknowledgement per number per this many hours. A parent who sends three
/// messages in a row gets one answer, not three.
const AUTO_REPLY_QUIET_HOURS = 12;

/// At most one "someone wrote in" alert this often, however many parents write.
/// The alert only ever says "go look at the inbox", so repeating it per message
/// would cost money and attention without saying anything new.
const ALERT_QUIET_MINUTES = 15;

/// How much of the message the alert quotes.
const ALERT_PREVIEW_CHARS = 160;

/**
 * The club's alert number, in the form Twilio insists on.
 *
 * It was set to a local "0507607277" in the deployed config and every alert
 * failed with "not a valid phone number" — silently, because the failure lands
 * in the log rather than in front of anyone. Normalising here means the setting
 * can be written the way a person would write it.
 */
function alertPhone(): string | null {
  if (!env.ADMIN_ALERT_PHONE) return null;
  try {
    return normalizePhone(env.ADMIN_ALERT_PHONE);
  } catch {
    // eslint-disable-next-line no-console
    console.error(`[whatsapp] ADMIN_ALERT_PHONE is not a usable number: ${env.ADMIN_ALERT_PHONE}`);
    return null;
  }
}

/**
 * Phrases meaning "stop messaging me", in the languages parents write in.
 *
 * Matching one does NOT silence the account. This number carries login codes
 * and payment notices: suppressing those would lock a family out of the app and
 * hide money they owe, which serves nobody. The message is instead logged under
 * its own template name so it stands out in the inbox and a human can call the
 * family. Were the club ever to send marketing — birthday greetings, say — this
 * would have to become a real suppression flag, because Meta requires honouring
 * opt-out for that category.
 */
const OPT_OUT_PATTERNS = [
  /^\s*stop\s*$/i,
  /^\s*unsubscribe\s*$/i,
  /הסר/,
  /להסיר/,
  /תסירו/,
  /ביטול/,
];

function looksLikeOptOut(body: string): boolean {
  return OPT_OUT_PATTERNS.some((pattern) => pattern.test(body));
}

export interface InboundMessage {
  /// E.164, with Twilio's "whatsapp:" prefix already stripped.
  from: string;
  body: string;
  messageSid: string;
  /// First attachment, if the parent sent one. A Twilio API URL, not public.
  mediaUrl?: string | null;
  mediaType?: string | null;
}

export interface InboundResult {
  optOut: boolean;
  autoReplied: boolean;
  /// Set when the number matches a family on file, so the row is attributed.
  userId: string | null;
}

export async function recordInboundWhatsApp(input: InboundMessage): Promise<InboundResult> {
  const optOut = looksLikeOptOut(input.body);

  const user = await prisma.user.findFirst({
    where: { OR: [{ phone: input.from }, { secondaryPhone: input.from }] },
    select: { id: true, fullName: true, locale: true },
  });

  await prisma.notificationLog.create({
    data: {
      userId: user?.id ?? null,
      // The column is named for the outbound case. On an inbound row it holds
      // the sender — either way, the number the row is *about*, which is what
      // lets one query assemble a two-way thread.
      toPhone: input.from,
      channel: 'WHATSAPP',
      direction: 'INBOUND',
      template: optOut ? 'inbound_optout' : 'inbound',
      body: input.body.slice(0, 1000),
      // Arrival is the whole lifecycle of an inbound message.
      status: 'DELIVERED',
      sentAt: new Date(),
      providerRef: input.messageSid,
      mediaUrl: input.mediaUrl ?? null,
      mediaType: input.mediaType ?? null,
    },
  });

  const autoReplied = await maybeAutoReply(input.from);

  // Deliberately not awaited: Twilio wants a prompt 2xx, and an alert that is
  // slow or fails must not cost us the message itself, which is already stored.
  void alertClubOfReply({
    from: input.from,
    fullName: user?.fullName ?? null,
    body: input.body,
    hasMedia: Boolean(input.mediaUrl),
  }).catch((err) => {
    // eslint-disable-next-line no-console
    console.error('[whatsapp] could not alert the club about an inbound message', err);
  });

  return { optOut, autoReplied, userId: user?.id ?? null };
}

async function maybeAutoReply(to: string): Promise<boolean> {
  if (!env.WHATSAPP_AUTO_REPLY) return false;

  // She does not need an acknowledgement of her own test message.
  if (to === alertPhone()) return false;

  const since = new Date(Date.now() - AUTO_REPLY_QUIET_HOURS * 60 * 60 * 1000);
  const recent = await prisma.notificationLog.count({
    where: { toPhone: to, template: 'auto_reply', createdAt: { gte: since } },
  });
  if (recent > 0) return false;

  // Free-form on purpose, and it is not an oversight that no contentSid is
  // passed. A parent messaging in opens Meta's 24-hour service window, and
  // inside it a reply needs no approved template and costs nothing. That window
  // is exactly the situation this function runs in.
  const result = await sendWhatsApp({
    to,
    body: autoReplyMessage(env.CLUB_CONTACT_PHONE),
    template: 'auto_reply',
  });

  return result.ok;
}

/**
 * Tells the club a parent has written in — by email and by WhatsApp.
 *
 * Both, because email alone was not enough: an address that quietly swallows
 * mail means a question sits unanswered until its 24-hour reply window has shut
 * on it, and then it cannot be answered without a template. The WhatsApp alert
 * is business-initiated to a number that has not messaged in, so unlike the
 * acknowledgement above it does need an approved template.
 */
async function alertClubOfReply(input: {
  from: string;
  fullName: string | null;
  body: string;
  hasMedia: boolean;
}): Promise<void> {
  const alertTo = alertPhone();

  // Her own test messages are not news.
  if (alertTo && input.from === alertTo) return;

  const since = new Date(Date.now() - ALERT_QUIET_MINUTES * 60 * 1000);
  const recent = await prisma.notificationLog.count({
    where: { template: 'reply_alert', createdAt: { gte: since } },
  });
  if (recent > 0) return;

  const local = formatLocalPhone(input.from);
  const label = input.fullName ? `${input.fullName} (${local})` : local;

  const trimmed = input.body.trim();
  const preview =
    (trimmed.length > ALERT_PREVIEW_CHARS ? `${trimmed.slice(0, ALERT_PREVIEW_CHARS)}…` : trimmed) ||
    (input.hasMedia ? '[תמונה]' : '…');

  const admin = await prisma.user.findFirst({
    where: {
      role: 'ADMIN',
      ...(alertTo ? { OR: [{ phone: alertTo }, { secondaryPhone: alertTo }] } : {}),
    },
    select: { id: true },
  });

  const body = replyAlertMessage({ fromLabel: label, preview });

  if (alertTo) {
    await sendWhatsApp({
      to: alertTo,
      body,
      template: 'reply_alert',
      userId: admin?.id ?? null,
      contentSid: env.TWILIO_REPLY_ALERT_TEMPLATE_SID || undefined,
      // {{1}} who wrote, {{2}} a preview of what they said.
      // A parent's message arrives with whatever line breaks they typed.
      contentVariables: env.TWILIO_REPLY_ALERT_TEMPLATE_SID
        ? { '1': asTemplateVariable(label), '2': asTemplateVariable(preview) }
        : undefined,
    });
  }

  if (env.adminEmails.length > 0) {
    await sendEmail({
      // Every address at once: one message, one log row, both mailboxes.
      to: env.adminEmails.join(', '),
      subject: `הודעה חדשה מ-${label}`,
      text: body,
      template: 'reply_alert',
      userId: admin?.id ?? null,
    });
  }
}

/// Ordered so an out-of-order callback cannot walk a message backwards.
const STATUS_RANK: Record<NotificationStatus, number> = {
  QUEUED: 0,
  SENT: 1,
  DELIVERED: 2,
  FAILED: 3,
};

function mapTwilioStatus(status: string): NotificationStatus | null {
  switch (status.toLowerCase()) {
    case 'accepted':
    case 'scheduled':
    case 'queued':
      return 'QUEUED';
    case 'sending':
    case 'sent':
      return 'SENT';
    case 'delivered':
    case 'read':
      return 'DELIVERED';
    case 'undelivered':
    case 'failed':
      return 'FAILED';
    default:
      return null;
  }
}

export interface StatusCallback {
  messageSid: string;
  status: string;
  errorCode?: string | null;
  errorMessage?: string | null;
}

/**
 * Applies a Twilio delivery receipt to the stored message.
 *
 * This is what makes a failed send visible. sendWhatsApp marks a row SENT the
 * moment Twilio accepts it, but WhatsApp failures are asynchronous: "this
 * number is not on WhatsApp" arrives minutes later, on this callback. The
 * club's roster was typed from paper lists, so some of those numbers have no
 * WhatsApp account at all — and until this existed, every one of them looked
 * like a success.
 */
export async function recordDeliveryStatus(input: StatusCallback): Promise<boolean> {
  const mapped = mapTwilioStatus(input.status);
  if (!mapped) return false;

  const log = await prisma.notificationLog.findFirst({
    where: { providerRef: input.messageSid },
    select: { id: true, status: true },
  });
  if (!log) return false;

  // Callbacks can arrive out of order — "sent" after "delivered" is normal.
  // A failure always wins: it is the one an admin has to see.
  if (mapped !== 'FAILED' && STATUS_RANK[mapped] <= STATUS_RANK[log.status]) return false;

  const error = [input.errorCode, input.errorMessage].filter(Boolean).join(' ').trim();

  await prisma.notificationLog.update({
    where: { id: log.id },
    data: {
      status: mapped,
      ...(error ? { error: error.slice(0, 1000) } : {}),
    },
  });

  if (mapped === 'FAILED') {
    // eslint-disable-next-line no-console
    console.warn(`[whatsapp] delivery failed for ${input.messageSid}: ${error || input.status}`);
  }

  return true;
}
