import { env } from '../env';
import { prisma } from '../prisma';
import { normalizePhone } from '../lib/phone';
import { withoutSport } from '../lib/sport-context';
import { emailList } from '../lib/emails';
import { messageEmail, sendEmail } from './email';
import { asTemplateVariable } from './messages';
import { messageButtonUrl, sendWhatsApp } from './whatsapp';

/**
 * Who hears about something the club has to act on — a new sign-up, a child
 * who may be registered twice.
 *
 * The admins of the sport it happened in, the super admin (who oversees every
 * sport), and every address in ADMIN_EMAIL (the club's shared inbox). Each
 * admin's own email address comes from their account (Staff screen).
 */
export async function adminAlertEmails(sportId: string | null): Promise<string[]> {
  const admins = await withoutSport(() =>
    prisma.user.findMany({
      where: {
        role: 'ADMIN',
        isActive: true,
        deletedAt: null,
        email: { not: null },
        OR: [{ sportId: null }, ...(sportId ? [{ sportId }] : [])],
      },
      select: { email: true },
    })
  );

  const all = [...env.adminEmails, ...admins.flatMap((a) => emailList(a.email))].filter(Boolean);
  // One copy each, however an address is capitalised.
  const seen = new Set<string>();
  return all.filter((address) => {
    const key = address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Tells the club. Never throws: the thing being reported has already
 * happened and must not be undone because a notification failed.
 *
 * `body` is a message from messages.ts (club name, heading, text).
 */
export async function alertAdmins(input: { body: string; template: string; sportId: string | null; buttonPath?: string }): Promise<void> {
  try {
    const recipients = await adminAlertEmails(input.sportId);
    if (recipients.length > 0) {
      const message = messageEmail(input.body, {
        buttonUrl: input.buttonPath ? `${messageButtonUrl(input.sportId).replace(/\/+$/, '')}${input.buttonPath}` : messageButtonUrl(input.sportId),
        buttonLabel: 'מעבר לפאנל הניהול',
      });
      // One message to everyone: one log row, every mailbox.
      await sendEmail({ to: recipients.join(', '), ...message, template: input.template });
    }

    // The original WhatsApp alert phone, when the club runs on WhatsApp.
    if (!env.emailChannel && env.ADMIN_ALERT_PHONE) {
      await sendWhatsApp({
        to: normalizePhone(env.ADMIN_ALERT_PHONE),
        template: input.template,
        body: input.body,
        contentSid: env.TWILIO_DIRECT_TEMPLATE_SID || undefined,
        contentVariables: env.TWILIO_DIRECT_TEMPLATE_SID ? { '1': asTemplateVariable(input.body) } : undefined,
      });
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[alerts] could not tell the club (${input.template})`, err);
  }
}
