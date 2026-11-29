import { env } from '../env';

/**
 * Sending email over HTTPS instead of SMTP.
 *
 * The host blocks outbound SMTP. Both of Gmail's ports time out over IPv4
 * from this container — nodemailer then retries over IPv6 and dies with
 * ENETUNREACH, which is the error that surfaces and the one that misleads,
 * because the IPv6 leg was never the problem. Ports 25, 465 and 587 are shut
 * to stop hosts being used for spam, and no SMTP setting reopens them.
 *
 * Port 443 is not blocked, so the way out is a provider with an HTTP API.
 * Two are supported because they suit different moments: Brevo verifies a
 * single address by clicking a link, which gets email working today; Resend
 * authenticates a domain, which is the better long-term answer because mail
 * then comes from the club rather than from somebody's Gmail. Whichever key
 * is present is the one used.
 */

export type HttpMailProvider = 'resend' | 'brevo';

export function httpMailProvider(): HttpMailProvider | null {
  if (env.RESEND_API_KEY) return 'resend';
  if (env.BREVO_API_KEY) return 'brevo';
  return null;
}

export interface HttpMail {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: string | Buffer; contentType?: string }[];
}

export interface HttpMailResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
}

/// Both providers take attachments as base64. A Buffer is already bytes — a
/// spreadsheet, say — and only text needs telling that it is UTF-8, which is
/// what keeps the backup's Hebrew and Arabic intact on the way through.
const base64 = (content: string | Buffer) =>
  (Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')).toString('base64');

/// A name and address — "Club <a@b.com>" — split for the providers that want
/// them apart. Anything without angle brackets is taken as a bare address.
function splitFrom(from: string): { email: string; name?: string } {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return match ? { name: match[1] || undefined, email: match[2] } : { email: from.trim() };
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<HttpMailResult> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      // The provider is a web API; if it has not answered in twenty seconds
      // it is not going to, and a background job should not wait on it.
      signal: AbortSignal.timeout(20_000),
    });

    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;

    if (!response.ok) {
      // The provider's own words — "domain is not verified", "sender not
      // authorised" — are what tells somebody what to go and fix.
      const reason =
        (payload.message as string) ||
        ((payload.error as Record<string, string>)?.message ?? '') ||
        JSON.stringify(payload).slice(0, 300);
      return { ok: false, error: `${response.status} ${reason || response.statusText}` };
    }

    return { ok: true, providerRef: (payload.id as string) || (payload.messageId as string) || 'sent' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function sendOverHttp(mail: HttpMail): Promise<HttpMailResult> {
  const provider = httpMailProvider();
  if (!provider) return { ok: false, error: 'no email API key configured' };

  if (provider === 'resend') {
    return post(
      'https://api.resend.com/emails',
      { authorization: `Bearer ${env.RESEND_API_KEY}` },
      {
        from: mail.from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: mail.attachments?.map((a) => ({ filename: a.filename, content: base64(a.content) })),
      }
    );
  }

  const sender = splitFrom(mail.from);
  return post(
    'https://api.brevo.com/v3/smtp/email',
    { 'api-key': env.BREVO_API_KEY ?? '' },
    {
      sender,
      to: mail.to.map((email) => ({ email })),
      subject: mail.subject,
      textContent: mail.text,
      htmlContent: mail.html,
      attachment: mail.attachments?.map((a) => ({ name: a.filename, content: base64(a.content) })),
    }
  );
}

/**
 * What the provider did with a message after accepting it.
 *
 * "Sent" in our own log means the provider took it, nothing more. Brevo
 * answers a POST with a message id the moment it accepts, and whether that
 * message was then delivered, blocked, deferred or bounced is a separate
 * question with a separate answer — and the one that matters when somebody
 * says nothing arrived.
 *
 * A new Brevo account is the usual culprit: sends are accepted and held
 * until the account is activated, so the log reads perfectly while the
 * inbox stays empty.
 */
export interface MailEvent {
  event: string;
  email?: string;
  date?: string;
  reason?: string;
}

export async function deliveryEvents(messageId: string): Promise<{ events: MailEvent[]; error?: string }> {
  if (!env.BREVO_API_KEY) return { events: [], error: 'delivery lookup is only wired up for Brevo' };

  try {
    const url = new URL('https://api.brevo.com/v3/smtp/statistics/events');
    url.searchParams.set('messageId', messageId);
    url.searchParams.set('limit', '20');

    const response = await fetch(url, {
      headers: { 'api-key': env.BREVO_API_KEY, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });

    const payload = (await response.json().catch(() => ({}))) as { events?: MailEvent[]; message?: string };
    if (!response.ok) return { events: [], error: `${response.status} ${payload.message ?? response.statusText}` };

    return { events: payload.events ?? [] };
  } catch (err) {
    return { events: [], error: err instanceof Error ? err.message : String(err) };
  }
}
