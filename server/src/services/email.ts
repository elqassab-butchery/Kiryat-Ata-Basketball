import dns from 'node:dns';
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../env';
import { CLUB_NAME, formatMoney, paymentMethodLabel } from './messages';
import { prisma } from '../prisma';
import { httpMailProvider, sendOverHttp } from './email-http';

/**
 * Email delivery — the club's channel to families and admins.
 *
 * Until a provider is configured (Brevo / Resend API key, or SMTP), messages
 * are printed to the console and recorded in NotificationLog, so the whole
 * app is testable without an account. Setting the keys is the only change
 * needed to send for real.
 */

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /// Logical template name for the log: "otp", "welcome", ...
  template: string;
  userId?: string | null;
  /// Login codes must never be stored: anyone with database or admin-panel
  /// access could read a live code and sign in as that family.
  redactBody?: boolean;
  /// Files to send with it. Used for the backup email.
  attachments?: { filename: string; content: string | Buffer; contentType?: string }[];
}

/// What it takes to hand one email to the provider, with no database involved.
export type DeliverEmailInput = Omit<SendEmailInput, 'template' | 'userId'>;

/**
 * Escapes text for an HTML email body.
 *
 * Names are typed by families, so an unescaped name could put a working link
 * into a message the club's own mail server sends.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface SendEmailResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
  simulated: boolean;
}

/**
 * Addresses that can never receive mail.
 *
 * The names reserved for documentation and testing (RFC 2606 / RFC 6761):
 * example.com/.net/.org and the .example, .invalid and .test TLDs. The demo
 * families are seeded with example.com addresses, so a demo can "send" to all
 * of them without spending the provider's quota on bounces or hurting the
 * sender's reputation. They are recorded as sent, the same as when no
 * provider is configured.
 */
export function isUndeliverableAddress(address: string): boolean {
  return /@(?:[^@\s]+\.)?example\.(?:com|net|org)$|\.(?:example|invalid|test)$/i.test(address.trim());
}

let transporter: Transporter | null = null;

/*
 * Prefer IPv4 when resolving a hostname: some containers have no IPv6 route,
 * and an SMTP host resolving to AAAA first fails with ENETUNREACH.
 */
dns.setDefaultResultOrder('ipv4first');

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      // 465 is implicit TLS; 587 upgrades with STARTTLS.
      secure: env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 20_000,
    });
  }
  return transporter;
}

/// The address mail is sent as. Must be one the provider has verified.
export function mailFrom(): string | undefined {
  return env.MAIL_FROM || env.SMTP_FROM || env.SMTP_USER;
}

/**
 * Hands one email to the provider. Writes nothing — the caller owns the log
 * row, whether it created it a moment ago or pulled it off the outbox.
 */
export async function deliverEmail(input: DeliverEmailInput): Promise<SendEmailResult> {
  const recipients = input.to
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);
  const deliverable = recipients.filter((address) => !isUndeliverableAddress(address));

  // ---- Simulated: no provider configured, or nobody real to send to -------
  if (!env.emailEnabled || deliverable.length === 0) {
    // eslint-disable-next-line no-console
    console.log(
      [
        '',
        `─────────── Email (simulated — ${env.emailEnabled ? 'demo address' : 'email not configured'}) ───────────`,
        `to:      ${input.to}`,
        `subject: ${input.subject}`,
        ...(input.attachments?.length
          ? [`attached: ${input.attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(', ')}`]
          : []),
        '',
        // A login code must not land in production logs, where it stays valid.
        input.redactBody && env.isProd ? '[redacted]' : input.text,
        '───────────────────────────────────────────────────────────────',
        '',
      ].join('\n')
    );
    return { ok: true, simulated: true, providerRef: 'simulated' };
  }

  const from = mailFrom();
  if (!from) {
    const reason = 'MAIL_FROM is not set — no verified sender to send as';
    // eslint-disable-next-line no-console
    console.error(`[email] ${reason}`);
    return { ok: false, error: reason, simulated: false };
  }

  // ---- Over HTTPS (Brevo / Resend), preferred wherever it is configured ----
  //
  // Many hosts (Render among them) block outbound SMTP on every port.
  if (httpMailProvider()) {
    const sent = await sendOverHttp({
      from,
      to: deliverable,
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: input.attachments,
    });
    if (!sent.ok) {
      // eslint-disable-next-line no-console
      console.error('[email] delivery failed', sent.error);
    }
    return sent.ok
      ? { ok: true, providerRef: sent.providerRef, simulated: false }
      : { ok: false, error: sent.error, simulated: false };
  }

  // ---- SMTP ----------------------------------------------------------------
  try {
    const info = await getTransporter().sendMail({
      from,
      to: deliverable.join(', '),
      subject: input.subject,
      text: input.text,
      html: input.html,
      attachments: input.attachments,
    });
    return { ok: true, providerRef: info.messageId, simulated: false };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    // eslint-disable-next-line no-console
    console.error('[email] delivery failed', error);
    return { ok: false, error, simulated: false };
  }
}

/**
 * Logs an email and sends it immediately.
 *
 * The row is written as SENT up front and corrected if delivery fails. A
 * QUEUED email row therefore always means "waiting in the outbox", so the
 * outbox drain can never pick up — and send a second time — a message that
 * is being delivered right here.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const log = await prisma.notificationLog.create({
    data: {
      userId: input.userId ?? null,
      toPhone: input.to, // the column stores whichever address the channel uses
      channel: 'EMAIL',
      template: input.template,
      body: input.redactBody ? '[redacted]' : `${input.subject}\n\n${input.text}`,
      status: 'SENT',
      sentAt: new Date(),
    },
  });

  const result = await deliverEmail(input);

  await prisma.notificationLog.update({
    where: { id: log.id },
    data: result.ok
      ? { providerRef: result.providerRef }
      : { status: 'FAILED', sentAt: null, error: (result.error ?? 'unknown').slice(0, 1000) },
  });

  return result;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/// The crest's colours: deep indigo and amber.
const INDIGO = '#36265f';
const INDIGO_TINT = '#f6f4fb';
const AMBER = '#f6b81f';
const AMBER_TINT = '#fff8e6';
const INK = '#1f1b16';
const MUTED = '#5f5a6b';
const LINE = '#e6e2ee';

/// Absolute, because an email client has no site to resolve a relative path against.
function logoUrl(): string {
  return `${env.PUBLIC_SITE_URL.replace(/\/+$/, '')}/favicon-192.png`;
}

function siteRoot(): string {
  return env.PUBLIC_SITE_URL.replace(/\/+$/, '');
}

/// The letterhead every email shares: crest, club name, an amber rule.
function letterhead(): string {
  return `
    <table width="100%" cellpadding="0" cellspacing="0" style="background:${INDIGO};">
      <tr>
        <td style="padding:18px 22px;text-align:right;vertical-align:middle;color:#ffffff;font-size:18px;font-weight:bold;">${CLUB_NAME}</td>
        <td width="64" style="padding:12px 22px;text-align:left;vertical-align:middle;">
          <img src="${logoUrl()}" width="44" height="44" alt="" style="display:block;border:0;border-radius:8px;background:#ffffff;" />
        </td>
      </tr>
    </table>
    <div style="height:4px;background:${AMBER};line-height:4px;font-size:0;">&nbsp;</div>`;
}

function frame(inner: string, footer?: string): string {
  return `
<div dir="rtl" style="font-family:Arial,Helvetica,sans-serif;background:#f4f2f8;padding:24px 12px;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid ${LINE};border-radius:12px;overflow:hidden;">
    ${letterhead()}
    ${inner}
    <div style="padding:14px 22px;border-top:1px solid ${LINE};font-size:12px;color:${MUTED};">
      ${footer ?? `הודעה זו נשלחה ממערכת ${CLUB_NAME}.`}
    </div>
  </div>
</div>`.trim();
}

function button(url: string, label: string): string {
  return `
      <table cellpadding="0" cellspacing="0" style="margin:22px 0 4px;">
        <tr><td style="background:${INDIGO};border-radius:8px;">
          <a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;">${escapeHtml(label)}</a>
        </td></tr>
      </table>`;
}

/// One line of plain text as HTML, with any web address made clickable.
function lineToHtml(line: string): string {
  return escapeHtml(line).replace(
    /(https?:\/\/[^\s<]+)/g,
    (url) => `<a href="${url}" style="color:${INDIGO};font-weight:bold;">${url}</a>`
  );
}

/**
 * Wraps one of the plain-text messages from messages.ts as an email.
 *
 * Every family-facing message starts with the club's name, then a heading.
 * The name becomes the letterhead, the heading the subject and title, and the
 * rest the body. A message without that shape is shown whole under a
 * generic subject.
 */
export function messageEmail(body: string, options: { buttonUrl?: string; buttonLabel?: string } = {}) {
  const lines = body.split('\n');
  if (lines[0]?.trim() === CLUB_NAME) lines.shift();

  const heading = (lines.shift() ?? '').trim() || 'הודעה מהמועדון';
  while (lines.length && !lines[0].trim()) lines.shift();

  const subject = `${heading} · ${CLUB_NAME}`.slice(0, 150);
  const text = [CLUB_NAME, heading, '', ...lines].join('\n');

  const paragraphs = lines
    .map((line) =>
      line.trim()
        ? `<p style="margin:0 0 8px;font-size:15px;line-height:1.6;color:${INK};">${lineToHtml(line)}</p>`
        : '<div style="height:8px;"></div>'
    )
    .join('');

  const html = frame(`
    <div style="padding:24px 22px 18px;">
      <h1 style="margin:0 0 16px;font-size:20px;color:${INDIGO};">${escapeHtml(heading)}</h1>
      ${paragraphs}
      ${button(options.buttonUrl ?? siteRoot(), options.buttonLabel ?? 'כניסה לאתר המועדון')}
    </div>`);

  return { subject, text, html };
}

export function otpEmail(code: string, ttlMinutes: number) {
  const subject = `קוד התחברות: ${code} · ${CLUB_NAME}`;
  const text = `${CLUB_NAME}\n\nקוד ההתחברות שלך: ${code}\nהקוד תקף ל-${ttlMinutes} דקות.\nאל תעביר/י אותו לאף אחד.`;

  const html = frame(
    `
    <div style="padding:26px 22px;color:${INK};">
      <p style="margin:0 0 14px;font-size:15px;">קוד ההתחברות שלך לאתר המועדון:</p>
      <div style="font-size:34px;font-weight:bold;letter-spacing:10px;color:${INDIGO};
                  background:${AMBER_TINT};border:1px solid ${AMBER};border-radius:10px;
                  padding:16px;text-align:center;direction:ltr;">${code}</div>
      <p style="margin:18px 0 6px;font-size:14px;color:${MUTED};">הקוד תקף ל-${ttlMinutes} דקות.</p>
      <p style="margin:0;font-size:13px;color:${MUTED};">אל תעביר/י את הקוד לאף אחד. אם לא ביקשת קוד, אפשר להתעלם מהמייל.</p>
    </div>`,
    'קוד חד-פעמי — אין צורך להשיב למייל זה.'
  );

  return { subject, text, html };
}

/**
 * The club's registration details, as printed on the paper receipt book. A
 * receipt names the legal entity that took the money.
 */
const REGISTERED_NAME = CLUB_NAME;
const LEGAL_NAME = 'עמותת עירוני קריית אתא (ע"ר)';
const ASSOCIATION_NUMBER = '580000000';

/**
 * Payment receipt / קבלה.
 *
 * Modelled on the paper receipt book so a parent recognises it. Tables and
 * inline styles, because that is what email clients render reliably.
 */
export function receiptEmail(input: {
  parentName: string;
  childName: string;
  groupName: string;
  amount: number;
  currency: string;
  method: string;
  paidAt: Date;
  remaining: number;
  receiptNumber?: string | null;
}) {
  const d = input.paidAt;
  const when = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const money = (n: number) => formatMoney(n, input.currency);

  const subject = `קבלה — ${input.childName}${input.receiptNumber ? ` (${input.receiptNumber})` : ''} · ${CLUB_NAME}`;

  const rows: [string, string][] = [
    ['נתקבל מאת', input.parentName],
    ['עבור', input.childName],
    ['קבוצה', input.groupName],
    ['אמצעי תשלום', paymentMethodLabel(input.method)],
    ['תאריך', when],
  ];

  const text = [
    REGISTERED_NAME,
    LEGAL_NAME,
    `עמותה רשומה מס׳ ${ASSOCIATION_NUMBER}`,
    '',
    input.receiptNumber ? `קבלה מס׳ ${input.receiptNumber}` : 'קבלה',
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    `סה״כ ששולם: ${money(input.amount)}`,
    `יתרה לתשלום: ${money(input.remaining)}`,
    '',
    'קבלה ממוחשבת — אינה דורשת חתימה.',
  ].join('\n');

  const html = frame(
    `
    <table width="100%" cellpadding="0" cellspacing="0" style="background:${INDIGO_TINT};">
      <tr>
        <td style="padding:12px 22px;font-size:13px;color:${MUTED};">${LEGAL_NAME} · עמותה רשומה מס׳ ${ASSOCIATION_NUMBER}</td>
      </tr>
      <tr>
        <td style="padding:0 22px 12px;font-size:17px;font-weight:bold;color:${INK};">
          קבלה${input.receiptNumber ? ` &nbsp;<span style="color:${MUTED};font-weight:normal;">מס׳</span> ${escapeHtml(input.receiptNumber)}` : ''}
        </td>
      </tr>
    </table>

    <table width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;color:${INK};">
      ${rows
        .map(
          ([k, v]) =>
            `<tr>
               <td style="padding:10px 22px;color:${MUTED};width:38%;border-bottom:1px solid ${LINE};">${k}</td>
               <td style="padding:10px 22px;font-weight:bold;border-bottom:1px solid ${LINE};">${escapeHtml(v)}</td>
             </tr>`
        )
        .join('')}
      <tr>
        <td style="padding:14px 22px;font-size:15px;background:${AMBER_TINT};">סה״כ ששולם</td>
        <td style="padding:14px 22px;font-size:19px;font-weight:bold;color:${INDIGO};background:${AMBER_TINT};">${money(input.amount)}</td>
      </tr>
      <tr>
        <td style="padding:10px 22px;color:${MUTED};">יתרה לתשלום</td>
        <td style="padding:10px 22px;font-weight:bold;">${money(input.remaining)}</td>
      </tr>
    </table>`,
    'קבלה ממוחשבת — אינה דורשת חתימה.'
  );

  return { subject, text, html };
}

export function welcomeEmail(parentName: string) {
  return messageEmail(
    `${CLUB_NAME}\nברוכים הבאים ל${CLUB_NAME}\n\nשלום ${parentName}, ברוכים הבאים!\nניתן לצפות באימונים, במנויים ובתשלומים באזור האישי.\nהכניסה מתבצעת עם מספר הטלפון וקוד חד-פעמי שנשלח למייל.`
  );
}
