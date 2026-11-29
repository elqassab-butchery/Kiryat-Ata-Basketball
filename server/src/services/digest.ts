import { env } from '../env';
import { prisma } from '../prisma';
import { toNumber, round2 } from '../lib/serialize';
import { formatLocalPhone } from '../lib/phone';
import { backupFile } from './backup';
import { sendEmail } from './email';

/**
 * What happened today, sent to the club at the end of it.
 *
 * The club takes money in cash at the hall and records it afterwards, so the
 * only way to know a day's takings were entered correctly is to read them
 * back the same evening while somebody still remembers. A morning list is
 * already history; this is a list the person who collected it can still
 * check against the notes in their pocket.
 *
 * The backup rides along with it, which is also deliberate: a copy of the
 * club's data lands somewhere that is not the club's database every night,
 * without anyone having to remember to make one.
 */

/// The club's day, not the server's. Render runs in UTC and Israel does not.
const CLUB_TIMEZONE = 'Asia/Jerusalem';

/**
 * How far ahead of UTC Israel is at a given instant, in milliseconds.
 *
 * Read from the formatter rather than assumed, because it is +2 in winter
 * and +3 in summer. Built from the parts rather than by parsing a formatted
 * string back into a Date: that trick reads the result in whatever timezone
 * the process happens to run in, so it gives one answer on a laptop in
 * Israel and a different one on a server in UTC.
 */
function israelOffsetMs(at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: CLUB_TIMEZONE,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)])
  ) as Record<string, number>;

  // hour comes back as 24 at midnight in some runtimes.
  const asIfUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return asIfUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/// Local midnight in Israel, as an instant.
export function clubDayStart(at: Date = new Date()): Date {
  const offset = israelOffsetMs(at);

  // The Israeli wall clock, pretended to be UTC, so the date parts can be
  // truncated with plain arithmetic.
  const wall = new Date(at.getTime() + offset);
  wall.setUTCHours(0, 0, 0, 0);

  // Back to a real instant, using the offset in force at that midnight —
  // which is not always the one in force now, on the two nights a year the
  // clocks change.
  const midnight = new Date(wall.getTime() - offset);
  return new Date(wall.getTime() - israelOffsetMs(midnight));
}

/// The hour of the club's day, 0–23.
export function clubHour(at: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat('en-GB', { timeZone: CLUB_TIMEZONE, hour: '2-digit', hour12: false }).format(at)
  );
}

export interface Digest {
  day: string;
  payments: { family: string; child: string; amount: number; method: string; receipt: string | null }[];
  total: number;
  newFamilies: { name: string; phone: string; children: number }[];
  newChildren: number;
  overdueCount: number;
  overdueAmount: number;
}

export async function buildDigest(from: Date, to: Date): Promise<Digest> {
  const [payments, requests, children, overdue] = await Promise.all([
    prisma.payment.findMany({
      where: { status: 'COMPLETED', paidAt: { gte: from, lt: to } },
      orderBy: { paidAt: 'asc' },
      include: {
        subscription: {
          select: { child: { select: { firstName: true, lastName: true, parent: { select: { fullName: true } } } } },
        },
      },
    }),
    prisma.registrationRequest.findMany({
      where: { createdAt: { gte: from, lt: to } },
      include: { user: { select: { fullName: true, phone: true } }, children: { select: { id: true } } },
    }),
    prisma.child.count({ where: { createdAt: { gte: from, lt: to }, deletedAt: null } }),
    prisma.installment.findMany({
      where: { status: 'OVERDUE', subscription: { child: { deletedAt: null } } },
      select: { amount: true, paidAmount: true },
    }),
  ]);

  return {
    day: from.toISOString().slice(0, 10),
    payments: payments.map((p) => ({
      family: p.subscription.child.parent.fullName,
      child: `${p.subscription.child.firstName} ${p.subscription.child.lastName}`,
      amount: toNumber(p.amount),
      method: p.method,
      receipt: p.receiptNumber,
    })),
    total: round2(payments.reduce((sum, p) => sum + toNumber(p.amount), 0)),
    newFamilies: requests.map((r) => ({
      name: r.user.fullName,
      phone: formatLocalPhone(r.user.phone),
      children: r.children.length,
    })),
    newChildren: children,
    overdueCount: overdue.length,
    overdueAmount: round2(overdue.reduce((sum, i) => sum + (toNumber(i.amount) - toNumber(i.paidAmount)), 0)),
  };
}

function render(digest: Digest): string {
  const lines: string[] = [`סיכום יומי — ${digest.day}`, ''];

  if (digest.payments.length === 0) {
    lines.push('לא נרשמו תשלומים היום.');
  } else {
    lines.push(`תשלומים שנרשמו היום: ${digest.payments.length}, סך ${digest.total} ₪`, '');
    for (const p of digest.payments) {
      lines.push(`  ${p.amount} ₪  ${p.child} (${p.family})  ${p.method}${p.receipt ? `  קבלה ${p.receipt}` : ''}`);
    }
  }

  lines.push('');
  if (digest.newFamilies.length > 0) {
    lines.push(`בקשות הרשמה חדשות: ${digest.newFamilies.length}`);
    for (const f of digest.newFamilies) lines.push(`  ${f.name} — ${f.phone} (${f.children} ילדים)`);
    lines.push('');
  }
  if (digest.newChildren > 0) lines.push(`ילדים שנוספו היום: ${digest.newChildren}`, '');

  lines.push(`תשלומים באיחור כרגע: ${digest.overdueCount}, סך ${digest.overdueAmount} ₪`);

  return lines.join('\n');
}

/**
 * Sends today's summary, once.
 *
 * The guard is the message log rather than a flag of its own: if a digest
 * for this club-day was already recorded, there is nothing to do. That
 * survives a restart and a redeploy, which a variable in memory would not —
 * and on a free instance that sleeps, the hourly job may well find itself
 * running the first tick after midnight with yesterday still unsent.
 */
export async function sendDailyDigest(options: { from?: Date; to?: Date; force?: boolean } = {}): Promise<{
  sent: boolean;
  reason?: string;
}> {
  const from = options.from ?? clubDayStart();
  const to = options.to ?? new Date();

  const day = from.toISOString().slice(0, 10);

  if (!options.force) {
    /*
     * Has the summary for *this day* gone out — not "has any summary gone
     * out since midnight".
     *
     * The difference bit: a catch-up for yesterday is recorded with today's
     * timestamp, so the by-timestamp guard then suppressed today's own
     * summary at eleven. A day that was caught up lost the next one. The
     * date is in the subject, which is stored at the head of the body, so
     * that is what gets matched.
     */
    const already = await prisma.notificationLog.count({
      where: { template: 'daily_digest', status: 'SENT', body: { contains: day } },
    });
    if (already > 0) return { sent: false, reason: `already sent for ${day}` };
  }

  if (env.adminEmails.length === 0) return { sent: false, reason: 'no admin email configured' };

  const digest = await buildDigest(from, to);

  const result = await sendEmail({
    to: env.adminEmails.join(', '),
    subject: `עירוני קריית אתא — סיכום יומי ${digest.day} · ${digest.total} ₪`,
    text: render(digest),
    template: 'daily_digest',
  });

  return { sent: result.ok, reason: result.ok ? undefined : result.error };
}

/// The club's day ends at this hour; the summary goes out once it has.
const DIGEST_HOUR = 23;

/**
 * Called on the hourly tick. Sends the summary when the day is done, and
 * catches up on a day that was missed.
 *
 * Missing one is the expected case, not the exceptional one: the instance
 * sleeps when nobody is using the site, and nobody is using it at eleven at
 * night. So a morning tick that finds yesterday unsent sends yesterday,
 * late, rather than skipping it — a day's takings arriving at eight the next
 * morning is worth far more than nothing.
 */
export async function runDailyDigestIfDue(): Promise<{ sent: boolean; reason?: string }> {
  const now = new Date();
  const today = clubDayStart(now);

  if (clubHour(now) >= DIGEST_HOUR) return sendDailyDigest({ from: today, to: now });

  // Earlier in the day: was yesterday ever reported? The guard inside
  // sendDailyDigest asks about the day itself, so it is safe to just ask.
  const yesterday = clubDayStart(new Date(today.getTime() - 60 * 60 * 1000));
  return sendDailyDigest({ from: yesterday, to: today });
}

/**
 * The monthly backup.
 *
 * Once a month rather than nightly, because the file is every family's
 * details and every payment the club has taken, and a copy of that landing
 * in two mailboxes every single night is more of it lying around than the
 * club needs. A month is the right distance: losing the database would cost
 * at most a few weeks of entries, and those are the weeks still fresh enough
 * for somebody to re-enter from the receipt book.
 *
 * Sent on the first of the month. Same guard as the summary — the message
 * log, not a flag — so a restart cannot cause a second one and a server that
 * was asleep on the first still sends it on the second.
 */
export async function runMonthlyBackupIfDue(): Promise<{ sent: boolean; reason?: string }> {
  const now = new Date();
  const monthStart = clubMonthStart(now);

  // By the month it covers, which is in the subject, for the same reason
  // the daily summary matches on its date.
  const month = clubMonthLabel(now);
  const already = await prisma.notificationLog.count({
    where: { template: 'monthly_backup', status: 'SENT', body: { contains: `גיבוי נתונים ${month}` } },
  });
  if (already > 0) return { sent: false, reason: `already sent for ${month}` };

  if (env.adminEmails.length === 0) return { sent: false, reason: 'no admin email configured' };

  return sendBackupEmail();
}

/**
 * The club's month as "yyyy-MM".
 *
 * Read off the Israeli calendar, not off the UTC instant: midnight on the
 * first of October in Israel is still the thirtieth of September in UTC, so
 * slicing the timestamp would have labelled the October backup "2026-09"
 * and the guard would never have matched its own subject.
 */
export function clubMonthLabel(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: CLUB_TIMEZONE, year: 'numeric', month: '2-digit' })
    .format(at)
    .slice(0, 7);
}

/// The first instant of the club's current month.
export function clubMonthStart(at: Date = new Date()): Date {
  const today = clubDayStart(at);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLUB_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
  const day = Number(parts.slice(8, 10));
  // Back up by however many days into the month we are, then take that day's
  // midnight — which keeps the clocks-change handling in one place.
  return clubDayStart(new Date(today.getTime() - (day - 1) * 24 * 60 * 60 * 1000));
}

/// Builds the workbook and mails it. Also what the owner's button calls.
export async function sendBackupEmail(): Promise<{ sent: boolean; reason?: string }> {
  if (env.adminEmails.length === 0) return { sent: false, reason: 'no admin email configured' };

  const backup = await backupFile();
  const month = clubMonthLabel();

  const result = await sendEmail({
    to: env.adminEmails.join(', '),
    subject: `עירוני קריית אתא — גיבוי נתונים ${month}`,
    text: [
      `גיבוי מלא של נתוני המועדון, נכון ל-${new Date().toISOString().slice(0, 10)}.`,
      '',
      `הורים: ${backup.counts.parents}`,
      `ילדים: ${backup.counts.children}`,
      `מנויים: ${backup.counts.subscriptions}`,
      `תשלומים: ${backup.counts.payments}`,
      '',
      'הקובץ מצורף כגיליון אקסל — גיליון לכל סוג רשומה.',
      'כדאי לשמור אותו מחוץ למערכת: זה העותק שיעזור אם משהו ישתבש.',
    ].join('\n'),
    template: 'monthly_backup',
    attachments: [{ filename: backup.filename, content: backup.content, contentType: backup.contentType }],
  });

  return { sent: result.ok, reason: result.ok ? undefined : result.error };
}
