import { env } from '../env';
import { prisma } from '../prisma';
import { ApiError } from '../lib/http';
import { withoutSport } from '../lib/sport-context';
import { joinEmails } from '../lib/emails';
import { deliverEmail, messageEmail } from './email';
import { deliverWhatsApp, messageButtonUrl, NO_EMAIL_ERROR, type SendMessageInput } from './whatsapp';

/// The channel fan-outs are queued on, set by MESSAGE_CHANNEL.
function outboxChannel(): 'EMAIL' | 'WHATSAPP' {
  return env.emailChannel ? 'EMAIL' : 'WHATSAPP';
}

/**
 * In email mode, swaps each message's phone for the recipient's email
 * address, in one query for the whole fan-out. Anyone with no address on file
 * comes back separately, so they can be logged as unreachable.
 */
async function addressed(messages: SendMessageInput[]): Promise<{ ready: SendMessageInput[]; unreachable: SendMessageInput[] }> {
  if (!env.emailChannel) return { ready: messages, unreachable: [] };

  const ids = [...new Set(messages.map((m) => m.userId).filter((id): id is string => Boolean(id)))];
  const users = await withoutSport(() =>
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } })
  );
  const emailOf = new Map(users.map((u) => [u.id, joinEmails(u.email)]));

  const ready: SendMessageInput[] = [];
  const unreachable: SendMessageInput[] = [];
  for (const message of messages) {
    const email = message.userId ? emailOf.get(message.userId) : null;
    if (email) ready.push({ ...message, to: email, channel: 'EMAIL', contentSid: undefined, contentVariables: undefined });
    else unreachable.push(message);
  }
  return { ready, unreachable };
}

/**
 * The outbox.
 *
 * A club-wide announcement is one message per family — several hundred of them.
 * Sending those inside the HTTP request meant several hundred sequential Twilio
 * calls before the response, which on a free Render instance times out
 * part-way through. Worse, it left no record of where it stopped: the admin saw
 * an error and had no way to tell who had already been messaged, so pressing
 * send again would message some families twice and others not at all.
 *
 * So a fan-out now writes QUEUED rows and returns. This drains them a chunk at
 * a time, and because the queue is the same NotificationLog the club reads,
 * progress survives a restart — an instance that dies mid-drain picks up
 * exactly where it left off, with no duplicates.
 */

/// How many messages one drain pass sends. Small enough that a pass finishes
/// well inside the interval it runs on, so passes never overlap.
const CHUNK_SIZE = 40;

/// Nothing is retried forever. A number with no WhatsApp account fails every
/// time, and a queue that keeps re-sending it never empties.
const MAX_ATTEMPTS = 3;

export interface DrainResult {
  sent: number;
  failed: number;
  /// Still queued after this pass, so a caller can tell whether to expect more.
  remaining: number;
}

/**
 * Queues messages for later delivery. Returns how many were accepted.
 *
 * The rows are identical to what sendWhatsApp would write, except they stay
 * QUEUED until the drain reaches them — which is why the columns carrying the
 * template SID and its variables exist.
 */
export async function enqueueWhatsApp(messages: SendMessageInput[]): Promise<number> {
  if (messages.length === 0) return 0;

  const { ready, unreachable } = await addressed(messages);

  // Families with no email address: one FAILED row each, so the message log
  // shows the admin exactly who still needs an address.
  if (unreachable.length > 0) {
    await prisma.notificationLog.createMany({
      data: unreachable.map((message) => ({
        userId: message.userId ?? null,
        toPhone: message.to,
        channel: 'EMAIL' as const,
        direction: 'OUTBOUND' as const,
        template: message.template,
        body: message.redactBody ? '[redacted]' : message.body,
        status: 'FAILED' as const,
        error: NO_EMAIL_ERROR,
      })),
    });
  }

  const fresh = await withoutRecentDuplicates(ready);
  if (fresh.length === 0) return 0;

  await assertUnderDailyLimit(fresh.length);

  const { count } = await prisma.notificationLog.createMany({
    data: fresh.map((message) => ({
      userId: message.userId ?? null,
      toPhone: message.to,
      channel: message.channel ?? 'WHATSAPP',
      direction: 'OUTBOUND' as const,
      template: message.template,
      body: message.redactBody ? '[redacted]' : message.body,
      status: 'QUEUED' as const,
      contentSid: message.contentSid ?? null,
      contentVariables: message.contentVariables ?? undefined,
    })),
  });

  return count;
}

/**
 * Sends up to CHUNK_SIZE queued WhatsApp messages, oldest first.
 *
 * Sequential on purpose: Twilio rate-limits bursts, and a club-wide send that
 * trips the limit would turn a slow delivery into a failed one.
 */
export async function drainOutbox(limit = CHUNK_SIZE): Promise<DrainResult> {
  const queued = await prisma.notificationLog.findMany({
    where: { status: 'QUEUED', channel: { in: ['WHATSAPP', 'EMAIL'] } },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: {
      id: true,
      sportId: true,
      channel: true,
      toPhone: true,
      body: true,
      template: true,
      contentSid: true,
      contentVariables: true,
    },
  });

  const result: DrainResult = { sent: 0, failed: 0, remaining: 0 };

  for (const message of queued) {
    /*
     * Claim the row before sending it.
     *
     * Reading a batch and then sending it is not safe on its own: any second
     * worker reading at the same moment sees the same rows still QUEUED and
     * delivers them too. That is not hypothetical — it happened the first time
     * a fan-out ran while Render's own drain was ticking, and the family got
     * the practice change twice from one queued row.
     *
     * updateMany with status in the WHERE is the atomic part: exactly one
     * worker's update matches, and everyone else gets count 0 and moves on.
     * Marking SENT before the send is deliberate — a message delivered twice is
     * worse than one recorded optimistically, and a failure below corrects it.
     */
    const claim = await prisma.notificationLog.updateMany({
      where: { id: message.id, status: 'QUEUED' },
      data: { status: 'SENT', sentAt: new Date() },
    });
    if (claim.count === 0) continue;

    const delivery =
      message.channel === 'EMAIL'
        ? await deliverEmail({
            to: message.toPhone,
            ...messageEmail(message.body, { buttonUrl: messageButtonUrl(message.sportId) }),
          })
        : await deliverWhatsApp({
            to: message.toPhone,
            body: message.body,
            template: message.template,
            contentSid: message.contentSid,
            contentVariables: (message.contentVariables as Record<string, string> | null) ?? null,
          });

    if (delivery.ok) {
      // Already marked SENT by the claim; all that is left is the provider's id.
      await prisma.notificationLog.update({
        where: { id: message.id },
        data: { providerRef: delivery.providerRef },
      });
      result.sent += 1;
      continue;
    }

    // Attempts are counted in the error text rather than in a column of their
    // own: the count only matters while a row is still queued, and the text is
    // what an admin reads when it stops being queued for good.
    const attempts = attemptsFrom(await currentError(message.id)) + 1;
    const note = `attempt ${attempts}/${MAX_ATTEMPTS}: ${delivery.error ?? 'unknown error'}`;

    await prisma.notificationLog.update({
      where: { id: message.id },
      // Walks the claim back: QUEUED again while attempts remain so the next
      // pass retries, FAILED once they are spent.
      data: {
        status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'QUEUED',
        sentAt: null,
        error: note.slice(0, 1000),
      },
    });

    if (attempts >= MAX_ATTEMPTS) result.failed += 1;
  }

  result.remaining = await prisma.notificationLog.count({
    where: { status: 'QUEUED', channel: { in: ['WHATSAPP', 'EMAIL'] } },
  });

  return result;
}

async function currentError(id: string): Promise<string | null> {
  const row = await prisma.notificationLog.findUnique({ where: { id }, select: { error: true } });
  return row?.error ?? null;
}

function attemptsFrom(error: string | null): number {
  const match = error?.match(/^attempt (\d+)\//);
  return match ? Number(match[1]) : 0;
}

/// How much is waiting to go out — shown to the admin after a fan-out.
export async function outboxDepth(): Promise<number> {
  return prisma.notificationLog.count({ where: { status: 'QUEUED', channel: { in: ['WHATSAPP', 'EMAIL'] } } });
}

/**
 * Drops anything already queued or sent to the same number recently.
 *
 * The club's message history showed this happening for real: the same four
 * payment reminders went to a family at 17:58 and again at 17:59, because a
 * button got pressed twice and nothing was checking. Identical text to the same
 * number inside the dedupe window is almost never intended, and the cost of
 * being wrong is asymmetric — a missed duplicate annoys a parent and costs
 * money, a wrongly-dropped one can be re-sent by waiting or editing the text.
 *
 * The window also covers duplicates inside a single batch, which is what
 * catches a family enrolled twice in the same fan-out.
 */
async function withoutRecentDuplicates(messages: SendMessageInput[]): Promise<SendMessageInput[]> {
  const since = new Date(Date.now() - env.WHATSAPP_DEDUPE_MINUTES * 60 * 1000);

  const phones = [...new Set(messages.map((m) => m.to))];
  const templates = [...new Set(messages.map((m) => m.template))];

  const recent = await prisma.notificationLog.findMany({
    where: {
      channel: outboxChannel(),
      direction: 'OUTBOUND',
      toPhone: { in: phones },
      template: { in: templates },
      createdAt: { gte: since },
      // A message that failed for good is fair to try again.
      status: { in: ['QUEUED', 'SENT', 'DELIVERED'] },
    },
    select: { toPhone: true, template: true, body: true },
  });

  const seen = new Set(recent.map((r) => `${r.toPhone}|${r.template}|${r.body}`));
  const fresh: SendMessageInput[] = [];

  for (const message of messages) {
    const key = `${message.to}|${message.template}|${message.redactBody ? '[redacted]' : message.body}`;
    if (seen.has(key)) continue;

    seen.add(key);
    fresh.push(message);
  }

  const skipped = messages.length - fresh.length;
  if (skipped > 0) {
    // eslint-disable-next-line no-console
    console.log(`[outbox] skipped ${skipped} duplicate message(s) already sent in the last ${env.WHATSAPP_DEDUPE_MINUTES}m`);
  }

  return fresh;
}

/**
 * Refuses a fan-out that would take the day past its ceiling.
 *
 * Whole rather than partial, on purpose. Half a club-wide announcement is the
 * worst outcome available: some families told, some not, and no way to tell
 * which from the outside. Better that the admin is stopped and can decide.
 */
async function assertUnderDailyLimit(incoming: number): Promise<void> {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);

  const today = await prisma.notificationLog.count({
    where: { channel: outboxChannel(), direction: 'OUTBOUND', createdAt: { gte: dayStart }, status: { not: 'FAILED' } },
  });

  if (today + incoming > env.WHATSAPP_DAILY_LIMIT) {
    throw ApiError.badRequest('daily_message_limit', {
      limit: env.WHATSAPP_DAILY_LIMIT,
      alreadyToday: today,
      requested: incoming,
    });
  }
}
