import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { env } from '../env';
import { prisma } from '../prisma';
import { withoutSport } from '../lib/sport-context';
import { emailList, maskEmail } from '../lib/emails';
import { liveAccountFirst } from './access';
import { ApiError } from '../lib/http';
import { otpMessage } from './messages';
import { sendWhatsApp } from './whatsapp';
import { otpEmail, sendEmail } from './email';

const CODE_LENGTH = 6;
const REQUEST_WINDOW_MINUTES = 15;
/// A phone may request at most this many codes per window.
///
/// The public demo is roomier: a presenter switches between the admin, parent
/// and player logins over and over, and being locked out mid-presentation is
/// worse than anything these limits protect there (demo codes are not sent).
const MAX_REQUESTS_PER_WINDOW = env.DEMO_MODE ? 40 : 5;
/// Wrong guesses a phone may make across all its codes in an hour. Requesting
/// fresh codes resets each code's own counter, so this is what actually caps
/// guessing against one account.
const MAX_FAILED_GUESSES_PER_HOUR = 10;

function generateCode(): string {
  // crypto.randomInt avoids the modulo bias of Math.random.
  const max = 10 ** CODE_LENGTH;
  return String(crypto.randomInt(0, max)).padStart(CODE_LENGTH, '0');
}

export interface RequestOtpResult {
  expiresAt: Date;
  /// Only populated when OTP_DEV_MODE is on, so you can log in without Twilio.
  devCode?: string;
  simulated: boolean;
  /// False when the provider rejected the message outright. A send can fail
  /// without being "simulated", and that used to pass for success.
  delivered: boolean;
  /// How the code was actually sent, so the UI can say "check your email".
  channel: 'email' | 'whatsapp';
  /// Masked destination, e.g. a***i@gmail.com.
  sentTo?: string;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Issues a login code and sends it.
 *
 * Email mode (the default): an existing account gets the code at the address
 * on file. A phone with no account is a family signing up, so they must give
 * an address (`email`); the code goes there, and the account is later created
 * with exactly that address — the code proves they can read it.
 *
 * An existing account with no address on file is refused rather than sent to
 * whatever address the caller types: that would let anyone who knows a
 * family's phone number take over the account. The club adds the address.
 *
 * An account with several addresses on file (e.g. two people sharing an admin
 * login) is answered with `choose_email` and the masked addresses; the caller
 * then asks again with `emailChoice` — the positions of the ones to use. Only
 * addresses already on the account can ever be chosen.
 */
export async function requestOtp(
  phone: string,
  ip?: string,
  email?: string | null,
  emailChoice?: number[] | null
): Promise<RequestOtpResult> {
  /*
   * Codes go only to the countries the club's families live in, so this
   * unauthenticated endpoint cannot be used to spend the club's sending quota.
   */
  if (!env.otpAllowedPrefixes.some((prefix) => phone.startsWith(prefix))) {
    throw ApiError.badRequest('invalid_phone');
  }

  const user = await withoutSport(() =>
    prisma.user.findFirst({
      where: { OR: [{ phone }, { secondaryPhone: phone }] },
      orderBy: liveAccountFirst,
      select: { id: true, email: true },
    })
  );

  // ---- where the code goes -------------------------------------------------
  let sendTo: string | null = null;
  let signUpEmail: string | null = null;

  if (env.emailChannel) {
    if (user) {
      const onFile = emailList(user.email);
      if (onFile.length > 1) {
        const picked = [...new Set(emailChoice ?? [])].filter((i) => Number.isInteger(i) && i >= 0 && i < onFile.length);
        if (picked.length === 0) {
          throw ApiError.badRequest('choose_email', { options: onFile.map(maskEmail) });
        }
        sendTo = picked.map((i) => onFile[i]).join(', ');
      } else {
        sendTo = onFile[0] ?? null;
      }
      // The public demo's accounts may have no address; the code is filled in
      // on screen there instead.
      if (!sendTo && !env.DEMO_MODE && !env.OTP_DEV_MODE) throw ApiError.badRequest('no_email_on_file');
    } else {
      const typed = email?.trim().toLowerCase() || '';
      if (!typed) throw ApiError.badRequest('email_required');
      if (!EMAIL_PATTERN.test(typed)) throw ApiError.badRequest('invalid_email');
      // Accounts store a list, so match the address exactly within each list.
      const candidates = await withoutSport(() =>
        prisma.user.findMany({ where: { email: { contains: typed, mode: 'insensitive' } }, select: { email: true } })
      );
      if (candidates.some((c) => emailList(c.email).includes(typed))) throw ApiError.badRequest('email_in_use');
      sendTo = typed;
      signUpEmail = typed;
    }
  }

  const windowStart = new Date(Date.now() - REQUEST_WINDOW_MINUTES * 60 * 1000);
  const recentCount = await prisma.otpCode.count({ where: { phone, createdAt: { gte: windowStart } } });

  if (recentCount >= MAX_REQUESTS_PER_WINDOW) {
    throw ApiError.tooMany('otp_rate_limited');
  }

  // A ceiling across every phone, so rotating numbers and addresses cannot
  // send without limit either. Far above what the club's families need.
  const dayStart = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const todayCount = await prisma.otpCode.count({ where: { createdAt: { gte: dayStart } } });
  if (todayCount >= env.OTP_DAILY_LIMIT) {
    // eslint-disable-next-line no-console
    console.error(`[otp] daily limit of ${env.OTP_DAILY_LIMIT} codes reached — refusing further sends`);
    throw ApiError.tooMany('otp_rate_limited');
  }

  // Any earlier unused code for this phone is void once a new one is issued.
  await prisma.otpCode.updateMany({
    where: { phone, consumedAt: null },
    data: { consumedAt: new Date() },
  });

  const code = generateCode();
  const codeHash = await bcrypt.hash(code, 10);
  const expiresAt = new Date(Date.now() + env.OTP_TTL_MINUTES * 60 * 1000);

  await prisma.otpCode.create({ data: { phone, codeHash, expiresAt, ip, email: signUpEmail } });

  if (env.emailChannel) {
    if (!sendTo) {
      // Demo account with no address: nothing to send, the screen shows the code.
      return { expiresAt, devCode: env.OTP_DEV_MODE || env.DEMO_MODE ? code : undefined, simulated: true, delivered: true, channel: 'email' };
    }

    const message = otpEmail(code, env.OTP_TTL_MINUTES);
    const result = await sendEmail({
      to: sendTo,
      subject: message.subject,
      text: message.text,
      html: message.html,
      template: 'otp',
      userId: user?.id ?? null,
      redactBody: true,
    });

    return {
      expiresAt,
      // The demo shows nothing once the code really went out by email: the
      // person reads it in their inbox. Only a demo account with no real
      // address (example.com, or none) still gets it handed back.
      devCode: env.OTP_DEV_MODE || (env.DEMO_MODE && result.simulated) ? code : undefined,
      simulated: result.simulated,
      delivered: result.ok,
      channel: 'email',
      sentTo: sendTo.split(', ').map(maskEmail).join(', '),
    };
  }

  // ---- WhatsApp (MESSAGE_CHANNEL=whatsapp) ----------------------------------
  const result = await sendWhatsApp({
    to: phone,
    body: otpMessage(code, env.OTP_TTL_MINUTES),
    template: 'otp',
    userId: user?.id ?? null,
    redactBody: true,
    contentSid: env.TWILIO_OTP_TEMPLATE_SID || undefined,
    contentVariables: env.TWILIO_OTP_TEMPLATE_SID ? { '1': code } : undefined,
  });

  return {
    expiresAt,
    devCode: env.OTP_DEV_MODE || (env.DEMO_MODE && result.simulated) ? code : undefined,
    simulated: result.simulated,
    delivered: result.ok,
    channel: 'whatsapp',
  };
}

/**
 * Checks a submitted code. Attempts are counted on the stored row so a brute
 * force burns the code rather than spinning forever.
 */
/// `consume: false` checks the code but leaves it usable — for a new family
/// whose correct code arrives before their name, so the same code still opens
/// the account once they add it.
/// Returns the address a sign-up code was emailed to, if any.
export async function verifyOtp(
  phone: string,
  code: string,
  { consume = true } = {}
): Promise<{ email: string | null }> {
  const hourStart = new Date(Date.now() - 60 * 60 * 1000);
  const failed = await prisma.otpCode.aggregate({
    where: { phone, createdAt: { gte: hourStart } },
    _sum: { attempts: true },
  });
  if ((failed._sum.attempts ?? 0) >= MAX_FAILED_GUESSES_PER_HOUR) {
    throw ApiError.tooMany('otp_rate_limited');
  }

  const record = await prisma.otpCode.findFirst({
    where: { phone, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  if (!record) throw ApiError.badRequest('otp_not_found');

  if (record.expiresAt < new Date()) {
    await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
    throw ApiError.badRequest('otp_expired');
  }

  /*
   * Claim the attempt before checking the code, in one conditional write.
   *
   * Reading the counter, comparing, then incrementing let a burst of parallel
   * guesses all read "0 attempts so far" and all be compared — the limit held
   * only for guesses sent one after another. The database now hands out each
   * attempt exactly once, so at most OTP_MAX_ATTEMPTS guesses are ever checked.
   */
  const claimed = await prisma.otpCode.updateMany({
    where: { id: record.id, consumedAt: null, attempts: { lt: env.OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count === 0) {
    await prisma.otpCode.updateMany({ where: { id: record.id, consumedAt: null }, data: { consumedAt: new Date() } });
    throw ApiError.badRequest('otp_too_many_attempts');
  }

  const matches = await bcrypt.compare(code, record.codeHash);
  if (!matches) throw ApiError.badRequest('otp_invalid');

  if (!consume) {
    await prisma.otpCode.update({ where: { id: record.id }, data: { attempts: { decrement: 1 } } });
    return { email: record.email };
  }

  // Single use, even if the right code arrives twice at the same moment.
  const consumed = await prisma.otpCode.updateMany({
    where: { id: record.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count === 0) throw ApiError.badRequest('otp_not_found');

  // A correct code is not a failed guess: keep it out of the hourly count.
  await prisma.otpCode.update({ where: { id: record.id }, data: { attempts: { decrement: 1 } } });
  return { email: record.email };
}

/// Housekeeping: drop codes older than a day. Called on a timer from index.ts.
export async function purgeExpiredOtps(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const { count } = await prisma.otpCode.deleteMany({ where: { createdAt: { lt: cutoff } } });
  return count;
}
