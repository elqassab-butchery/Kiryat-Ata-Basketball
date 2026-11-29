import type { NotificationChannel } from '@prisma/client';
import { env } from '../env';
import { prisma } from '../prisma';
import { currentSportId, siteUrl, withoutSport } from '../lib/sport-context';
import { liveAccountFirst } from './access';
import { joinEmails } from '../lib/emails';
import { messageEmail, sendEmail } from './email';

/**
 * WhatsApp delivery through Twilio.
 *
 * Until TWILIO_* credentials are filled in, every message is written to the
 * console and stored in NotificationLog as sent, so the whole app is testable
 * end to end without an account. Adding the credentials to .env is the only
 * change needed to go live — no code edits.
 *
 * Delivery is split from logging on purpose. `sendWhatsApp` does both, for the
 * messages that must go out while someone is waiting — a login code, a typed
 * reply. Fan-outs instead queue rows and let outbox.ts drain them, and that
 * drain needs to deliver a message whose log row already exists.
 */

export interface SendMessageInput {
  to: string; // E.164, e.g. +972506101532
  body: string;
  /// Login codes must never be stored: anyone with database or admin-panel
  /// access could read a live code and sign in as that parent.
  redactBody?: boolean;
  template: string; // logical name for the log: "otp", "schedule_change", ...
  userId?: string | null;
  channel?: NotificationChannel;
  /// Twilio content template SID, required for production senders outside the
  /// 24-hour customer-service window.
  contentSid?: string;
  contentVariables?: Record<string, string>;
}

export interface SendMessageResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
  simulated: boolean;
}

/// What it takes to hand one message to Twilio, with no database involved.
export interface DeliverInput {
  to: string;
  body: string;
  template?: string;
  contentSid?: string | null;
  contentVariables?: Record<string, string> | null;
  /// Keeps the body out of the simulated-send log in production (login codes).
  redactBody?: boolean;
}

// Lazily constructed so the app boots even when the twilio package config is absent.
let twilioClient: ReturnType<typeof createClient> | null = null;

function createClient() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const twilio = require('twilio');
  return twilio(env.TWILIO_ACCOUNT_SID as string, env.TWILIO_AUTH_TOKEN as string);
}

function getClient() {
  if (!twilioClient) twilioClient = createClient();
  return twilioClient;
}

function toWhatsAppAddress(e164: string): string {
  return e164.startsWith('whatsapp:') ? e164 : `whatsapp:${e164}`;
}

/**
 * Hands one message to Twilio. Writes nothing — the caller owns the log row,
 * whether it created it a moment ago or pulled it off the queue.
 */
export async function deliverWhatsApp(input: DeliverInput): Promise<SendMessageResult> {
  // ---- Fallback mode: no Twilio configured yet -----------------------------
  if (!env.twilioEnabled) {
    // eslint-disable-next-line no-console
    console.log(
      [
        '',
        '─────────── WhatsApp (simulated — Twilio not configured) ───────────',
        `to:       ${input.to}`,
        `template: ${input.template ?? '—'}`,
        '',
        // A login code must not land in production logs, where it stays valid.
        input.redactBody && env.isProd ? '[redacted]' : input.body,
        '────────────────────────────────────────────────────────────────────',
        '',
      ].join('\n')
    );

    return { ok: true, simulated: true, providerRef: 'simulated' };
  }

  // ---- Real delivery -------------------------------------------------------
  try {
    const payload: Record<string, unknown> = { to: toWhatsAppAddress(input.to) };

    if (env.TWILIO_MESSAGING_SERVICE_SID) {
      payload.messagingServiceSid = env.TWILIO_MESSAGING_SERVICE_SID;
    } else {
      payload.from = toWhatsAppAddress(env.TWILIO_WHATSAPP_FROM as string);
    }

    if (input.contentSid) {
      payload.contentSid = input.contentSid;
      if (input.contentVariables) payload.contentVariables = JSON.stringify(input.contentVariables);
    } else {
      payload.body = input.body;
    }

    const message = await getClient().messages.create(payload as never);

    return { ok: true, providerRef: message.sid, simulated: false };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);

    // eslint-disable-next-line no-console
    console.error('[whatsapp] delivery failed', error);
    return { ok: false, error, simulated: false };
  }
}

// ---------------------------------------------------------------------------
// Email mode (MESSAGE_CHANNEL=email)
// ---------------------------------------------------------------------------

/**
 * The email address a message to this person should go to.
 *
 * By account when the caller knows it, otherwise by phone (either guardian's
 * number). Unscoped: a family can belong to any sport, and the request's sport
 * must not hide the account the message is for.
 */
export async function recipientEmail(phone: string, userId?: string | null): Promise<{ email: string | null; userId: string | null }> {
  const user = await withoutSport(() =>
    userId
      ? prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true } })
      : prisma.user.findFirst({
          where: { OR: [{ phone }, { secondaryPhone: phone }] },
          orderBy: liveAccountFirst,
          select: { id: true, email: true },
        })
  );
  return { email: joinEmails(user?.email), userId: user?.id ?? userId ?? null };
}

/// The button under every message: the sport's own site, or the club's front door.
export function messageButtonUrl(sportId: string | null): string {
  return siteUrl('/', sportId);
}

/**
 * Sends what would have been a WhatsApp message as an email instead.
 *
 * A person with no address on file cannot be reached, and that is recorded
 * as a FAILED row with a readable reason rather than dropped, so the admin's
 * message log shows exactly which families still need an email address.
 */
async function sendAsEmail(input: SendMessageInput): Promise<SendMessageResult> {
  const { email, userId } = await recipientEmail(input.to, input.userId);

  if (!email) {
    await prisma.notificationLog.create({
      data: {
        userId,
        toPhone: input.to,
        channel: 'EMAIL',
        template: input.template,
        body: input.redactBody ? '[redacted]' : input.body,
        status: 'FAILED',
        error: NO_EMAIL_ERROR,
      },
    });
    return { ok: false, error: NO_EMAIL_ERROR, simulated: false };
  }

  const message = messageEmail(input.body, { buttonUrl: messageButtonUrl(currentSportId()) });
  return sendEmail({
    to: email,
    subject: message.subject,
    text: message.text,
    html: message.html,
    template: input.template,
    userId,
    redactBody: input.redactBody,
  });
}

/// The reason recorded for a person who has no email address on file.
export const NO_EMAIL_ERROR = 'אין כתובת מייל בחשבון';

/**
 * Logs a message and sends it immediately.
 *
 * For anything with someone waiting on the other end: a login code, a reply an
 * admin just typed, a receipt notice. A fan-out to every parent should queue
 * instead — see enqueueWhatsApp in outbox.ts.
 *
 * In email mode (the default) it goes to the recipient's email address.
 */
export async function sendWhatsApp(input: SendMessageInput): Promise<SendMessageResult> {
  if (env.emailChannel) return sendAsEmail(input);

  const channel = input.channel ?? 'WHATSAPP';

  const log = await prisma.notificationLog.create({
    data: {
      userId: input.userId ?? null,
      toPhone: input.to,
      channel,
      template: input.template,
      body: input.redactBody ? '[redacted]' : input.body,
      status: 'QUEUED',
      contentSid: input.contentSid ?? null,
      contentVariables: input.contentVariables ?? undefined,
    },
  });

  const result = await deliverWhatsApp({
    to: input.to,
    body: input.body,
    redactBody: input.redactBody,
    template: input.template,
    contentSid: input.contentSid,
    contentVariables: input.contentVariables,
  });

  await prisma.notificationLog.update({
    where: { id: log.id },
    data: result.ok
      ? { status: 'SENT', sentAt: new Date(), providerRef: result.providerRef }
      : { status: 'FAILED', error: (result.error ?? '').slice(0, 1000) },
  });

  return result;
}
