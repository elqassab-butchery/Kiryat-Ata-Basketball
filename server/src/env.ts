import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Works both in dev (src/env.ts -> server/.env) and after build (dist/env.js ->
// server/.env), with the working directory as a last resort.
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

const booleanish = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

/// Like `booleanish`, but an absent value means true. Used for behaviour that
/// should be on unless deliberately switched off.
const booleanishDefaultTrue = z
  .string()
  .optional()
  .transform((v) => v === undefined || v === '' || v === 'true' || v === '1');

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required. Copy .env.example to .env and fill it in.'),
  /// Unpooled endpoint, used by Prisma migrations only. Optional: without it
  /// Prisma falls back to DATABASE_URL.
  DIRECT_URL: z.string().optional(),

  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  JWT_ACCESS_SECRET: z.string().min(8),
  JWT_REFRESH_SECRET: z.string().min(8),
  ACCESS_TOKEN_TTL: z.string().default('30m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  OTP_TTL_MINUTES: z.coerce.number().default(5),
  OTP_MAX_ATTEMPTS: z.coerce.number().default(5),
  OTP_DEV_MODE: booleanish,
  /**
   * Public demo: the login code is shown on the login screen instead of being
   * sent, so anyone with the link can try the app with the demo phone numbers.
   * Unlike OTP_DEV_MODE it is allowed in production and on a hosted database —
   * which is exactly why it must be off for a real club with real families.
   */
  DEMO_MODE: booleanish,
  /// Codes a day across every phone — a ceiling on what an unauthenticated
  /// endpoint can spend on WhatsApp, far above what the club needs.
  OTP_DAILY_LIMIT: z.coerce.number().int().positive().default(300),
  /// Comma-separated country prefixes a login code may be sent to.
  OTP_ALLOWED_COUNTRIES: z.string().default('+972'),

  ADMIN_PHONE: z.string().default('0501110000'),
  /**
   * Where club-wide alerts go: a new sign-up, a parent writing in.
   *
   * One address or several, separated by commas. It was a single address,
   * which meant the club's own mailbox saw none of this — everything landed
   * with one person, and an alert only one person can see is an alert the
   * club misses whenever that person is busy.
   */
  ADMIN_EMAIL: z
    .string()
    .default(''),
  ADMIN_NAME: z.string().default('Club Admin'),
  DEFAULT_COUNTRY_CODE: z.string().default('+972'),

  // --- email (OTP delivery until WhatsApp is live) -------------------------
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),

  /**
   * Sending email over HTTPS instead of SMTP.
   *
   * The host blocks outbound SMTP — every port times out — so a provider
   * with an HTTP API is the only way email leaves this server. Set one of
   * these and it is used in preference to SMTP; set neither and the server
   * falls back to SMTP, which is right for a machine that can reach it.
   *
   * Brevo verifies a single address by email and works the same day. Resend
   * authenticates a domain, so mail comes from the club rather than from
   * somebody's Gmail, which is the better answer once DNS is done.
   */
  RESEND_API_KEY: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),

  /**
   * The address the club's email is sent *from*.
   *
   * It has to be one the provider has verified, and it is not the same thing
   * as an address the club reads. This used to fall back to the first
   * ADMIN_EMAIL, which quietly made the club's hotmail inbox the sender the
   * moment the SMTP settings were removed — Brevo was then asked to send as
   * an address nobody had verified, accepted it, and recorded an error.
   *
   * No fallback now. Without it the server refuses to send and says so,
   * which is a better outcome than mail that is accepted and vanishes.
   */
  MAIL_FROM: z.string().optional(),

  /**
   * How the club reaches families and admins: login codes, practice changes,
   * games, announcements, payment reminders, receipts, registration news.
   *
   * "email" (the default) sends everything to the address on the account.
   * "whatsapp" is the original Twilio route, kept for when the club is ready
   * for it — every WhatsApp setting below only matters in that mode.
   */
  MESSAGE_CHANNEL: z.enum(['email', 'whatsapp']).default('email'),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_WHATSAPP_FROM: z.string().optional(),
  TWILIO_MESSAGING_SERVICE_SID: z.string().optional(),
  // Meta requires a pre-approved template for any business-initiated message
  // sent outside the 24-hour customer-service window. Each of these maps to one
  // approved template in the Twilio console; when a SID is absent the service
  // falls back to free-form text, which works in the sandbox and inside the
  // 24h window.
  TWILIO_OTP_TEMPLATE_SID: z.string().optional(),
  TWILIO_SCHEDULE_TEMPLATE_SID: z.string().optional(),
  TWILIO_REMINDER_TEMPLATE_SID: z.string().optional(),
  TWILIO_ANNOUNCEMENT_TEMPLATE_SID: z.string().optional(),
  TWILIO_EVENT_TEMPLATE_SID: z.string().optional(),
  TWILIO_RECEIPT_TEMPLATE_SID: z.string().optional(),

  /// The public origin Twilio was given for the webhook URLs, e.g.
  /// https://reineh-api.onrender.com. Needed only when the URL rebuilt from the
  /// request headers differs from what the console has, which makes every
  /// signature check fail.
  TWILIO_WEBHOOK_BASE_URL: z.string().optional(),
  /// Answer a parent who messages the club's number. On unless set to false.
  WHATSAPP_AUTO_REPLY: booleanishDefaultTrue,

  /**
   * Send payment reminders on the hourly timer.
   *
   * Off by default, and deliberately so: every reminder costs money, and the
   * club sends these when it decides to, from the finance screen. An hourly
   * sweep nobody asked for is how a balance drains overnight.
   */
  PAYMENT_REMINDERS_AUTO: booleanish,

  /**
   * Ceiling on outbound WhatsApp messages queued in a day.
   *
   * A fan-out that would cross it is refused whole rather than half-sent, so
   * the admin finds out before the money is gone instead of afterwards. Raise
   * it deliberately for a genuine club-wide send.
   */
  WHATSAPP_DAILY_LIMIT: z.coerce.number().default(400),

  /**
   * A message identical to one already queued or sent to the same number
   * within this many minutes is dropped rather than queued again.
   *
   * This is the guard against sending everything twice — a double-clicked
   * button, a re-pressed "notify", a job that ran when it should not have.
   */
  WHATSAPP_DEDUPE_MINUTES: z.coerce.number().default(180),
  /// Where that answer tells them to turn if it is urgent. Blank omits the line.
  CLUB_CONTACT_PHONE: z.string().optional(),

  /**
   * This service's own public address, used only to keep it awake.
   *
   * Render's free tier stops the instance after about fifteen minutes with no
   * inbound request, and the next visitor then waits out a cold start. A
   * request the service makes to itself still counts as inbound traffic, so a
   * quiet evening no longer puts it to sleep. Blank disables the whole thing.
   *
   * Normally unset: Render fills RENDER_EXTERNAL_URL in on its own, and using
   * that means nothing here has to know the service's hostname or be corrected
   * if it ever changes. This is the override for hosting that does not.
   */
  PUBLIC_API_URL: z.string().optional(),

  /// Set by Render itself on a web service — this service's own https address.
  /// Declared so zod keeps it; nothing needs to configure it.
  RENDER_EXTERNAL_URL: z.string().optional(),

  /// The club's public site, used to build links that travel out in messages —
  /// a receipt link has to work when tapped from WhatsApp, so it cannot be
  /// relative and cannot be localhost in production.
  PUBLIC_SITE_URL: z.string().default('https://kiryat-ata-basketball.vercel.app'),

  /**
   * The template that carries an admin's own words to a parent.
   *
   * Meta blocks free-form messages outside the 24-hour reply window, so a
   * message the club starts — or an answer that came too late — has to travel
   * inside an approved template. This one's body is a single variable, which
   * makes it the general-purpose one: {{1}} is whatever was typed.
   */
  TWILIO_DIRECT_TEMPLATE_SID: z.string().optional(),
  /// A real phone that gets a WhatsApp the moment a parent writes in. Email
  /// alerts go out regardless; this exists because mail gets missed, and a
  /// missed message becomes unanswerable once its reply window shuts.
  ADMIN_ALERT_PHONE: z.string().optional(),
  /// {{1}} who wrote, {{2}} a preview of the message.
  TWILIO_REPLY_ALERT_TEMPLATE_SID: z.string().optional(),

  // --- media uploads (player card photos & videos) -------------------------
  // Cloudinary's free tier. Absent, the player card still works — it just
  // shows the "uploads not configured" note instead of the upload button.
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),

  PAYMENT_PROVIDER: z.enum(['manual', 'maslaka']).default('manual'),
  MASLAKA_BASE_URL: z.string().optional(),
  MASLAKA_MERCHANT_ID: z.string().optional(),
  MASLAKA_API_KEY: z.string().optional(),
  MASLAKA_SECRET: z.string().optional(),
  PAYMENT_RETURN_URL: z.string().default('http://localhost:5173/payments/return'),
  PAYMENT_WEBHOOK_SECRET: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`\nInvalid environment configuration:\n${issues}\n`);
  process.exit(1);
}

const raw = parsed.data;

export const env = {
  ...raw,
  isProd: raw.NODE_ENV === 'production',
  emailChannel: raw.MESSAGE_CHANNEL === 'email',
  // Browsers send Origin with no trailing slash, but a URL copied from a
  // dashboard usually has one. Normalise so both forms match.
  otpAllowedPrefixes: raw.OTP_ALLOWED_COUNTRIES.split(',')
    .map((prefix) => prefix.trim())
    .filter(Boolean),
  corsOrigins: raw.CORS_ORIGINS.split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  /// Everyone who should hear about a sign-up, as a list. Anything that is
  /// not an address is dropped rather than failing the boot: a stray comma in
  /// the dashboard should cost one recipient, not the whole service.
  adminEmails: raw.ADMIN_EMAIL.split(',')
    .map((address) => address.trim())
    .filter((address) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)),
  /// True once SMTP credentials are present; until then emails are logged only.
  /// True when email can actually be sent, by whichever road. An API key
  /// needs no SMTP settings at all.
  emailEnabled: Boolean(
    raw.RESEND_API_KEY || raw.BREVO_API_KEY || (raw.SMTP_HOST && raw.SMTP_USER && raw.SMTP_PASS)
  ),
  /// True once Cloudinary credentials are present; until then the player card
  /// is read-only and the upload button explains why.
  cloudinaryEnabled: Boolean(
    raw.CLOUDINARY_CLOUD_NAME && raw.CLOUDINARY_API_KEY && raw.CLOUDINARY_API_SECRET
  ),
  /// True once Twilio credentials are present; until then messages are logged only.
  twilioEnabled: Boolean(
    raw.TWILIO_ACCOUNT_SID &&
      raw.TWILIO_AUTH_TOKEN &&
      (raw.TWILIO_WHATSAPP_FROM || raw.TWILIO_MESSAGING_SERVICE_SID)
  ),
};

// Guard against shipping the dev OTP escape hatch to production.
if (env.isProd && env.OTP_DEV_MODE) {
  // eslint-disable-next-line no-console
  console.error('OTP_DEV_MODE must be false when NODE_ENV=production.');
  process.exit(1);
}

/*
 * Dev mode returns every login code in the API response. Against a hosted
 * database — the club's real one — that hands out real families' codes to
 * whoever can reach this server. Development belongs on a local database.
 */
const LOCAL_DB = /@(localhost|127\.0\.0\.1|\[::1\]|postgres|db)(:\d+)?\//;
if (env.OTP_DEV_MODE && !LOCAL_DB.test(env.DATABASE_URL)) {
  // eslint-disable-next-line no-console
  console.error('OTP_DEV_MODE is only allowed against a local database. Set OTP_DEV_MODE=false or point DATABASE_URL at localhost.');
  process.exit(1);
}

// Anyone holding the signing secret can mint an admin token, so production
// refuses short secrets and the placeholders from .env.example.
if (env.isProd) {
  for (const [name, value] of [
    ['JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET],
    ['JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET],
  ] as const) {
    if (value.length < 32 || value.startsWith('dev-') || value.startsWith('change-me')) {
      // eslint-disable-next-line no-console
      console.error(`${name} must be a random secret of at least 32 characters in production.`);
      process.exit(1);
    }
  }
}

export type Env = typeof env;
