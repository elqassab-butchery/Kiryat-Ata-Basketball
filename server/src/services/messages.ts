import type { EventType, ScheduleChangeType } from '@prisma/client';

/**
 * Outbound message bodies. Hebrew only.
 * Kept in one file so the club can reword messages without touching logic.
 *
 * The first line of every family-facing message is the club's name and the
 * second is its heading: the email wrapper (email.ts) turns the first into
 * the letterhead and the second into the subject line.
 */

export const CLUB_NAME = 'עירוני קריית אתא';
const NL = String.fromCharCode(10);

const DAY_NAMES = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

export function dayName(dayOfWeek: number): string {
  return DAY_NAMES[dayOfWeek] ?? String(dayOfWeek);
}

/// "יום שלישי 04/11/2026".
export function formatDate(date: Date): string {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `יום ${dayName(date.getDay())} ${d}/${m}/${y}`;
}

/// 120.00 ש"ח
export function formatMoney(amount: number, currency: string): string {
  return `${amount.toFixed(2)} ${currency === 'ILS' ? 'ש"ח' : currency}`;
}

export function otpMessage(code: string, ttlMinutes: number): string {
  return `${CLUB_NAME}${NL}קוד ההתחברות שלך: ${code}${NL}הקוד תקף ל-${ttlMinutes} דקות.${NL}אל תעביר/י אותו לאף אחד.`;
}

export interface ScheduleChangeMessageInput {
  type: ScheduleChangeType;
  groupName: string;
  originalDate: Date;
  newDate?: Date | null;
  newStartTime?: string | null;
  newEndTime?: string | null;
  newLocation?: string | null;
  reason?: string | null;
}

export function scheduleChangeMessage(input: ScheduleChangeMessageInput): string {
  const when = formatDate(input.originalDate);
  const time = input.newStartTime ? ` ${input.newStartTime}${input.newEndTime ? `-${input.newEndTime}` : ''}` : '';
  const lines: string[] = [CLUB_NAME, `עדכון אימונים - ${input.groupName}`, ''];

  switch (input.type) {
    case 'CANCELLED':
      lines.push(`האימון ב${when} מבוטל.`);
      break;
    case 'MOVED':
      lines.push(`האימון ב${when} הועבר ל${input.newDate ? formatDate(input.newDate) : when}${time}.`);
      break;
    case 'EXTRA':
      lines.push(`נוסף אימון ב${input.newDate ? formatDate(input.newDate) : when}${time}.`);
      break;
    case 'LOCATION':
      lines.push(`שינוי מיקום לאימון ב${when}.`);
      break;
  }

  if (input.newLocation) lines.push(`מיקום: ${input.newLocation}`);
  if (input.reason) lines.push(`סיבה: ${input.reason}`);

  return lines.join(NL);
}

export interface EventMessageInput {
  type: EventType;
  groupName: string;
  opponent?: string | null;
  date: Date;
  time: string;
  location?: string | null;
  rideTime?: string | null;
  rideLocation?: string | null;
}

export function eventMessage(input: EventMessageInput): string {
  const kind = input.type === 'HOME_GAME' ? 'משחק בית' : 'משחק חוץ';
  const lines: string[] = [CLUB_NAME, `משחק חדש - ${input.groupName}`, '', `${kind} — ${formatDate(input.date)} ${input.time}`];

  if (input.opponent) lines.push(`נגד: ${input.opponent}`);
  if (input.location) lines.push(`מיקום: ${input.location}`);

  if (input.type === 'AWAY_GAME' && input.rideTime) {
    lines.push(`יציאת ההסעה: ${formatDate(input.date)} ${input.rideTime}`);
    if (input.rideLocation) lines.push(`נקודת איסוף: ${input.rideLocation}`);
    lines.push('ניתן לענות באתר האם צריך הסעה או מגיעים באופן עצמאי.');
  }

  return lines.join(NL);
}

export function announcementMessage(title: string, body: string): string {
  return `${CLUB_NAME}${NL}${title}${NL}${NL}${body}`;
}

export function paymentReminderMessage(input: {
  childName: string;
  amount: number;
  currency: string;
  dueDate: Date;
  sequence: number;
  total: number;
}): string {
  return [
    CLUB_NAME,
    `תזכורת תשלום עבור ${input.childName}`,
    '',
    `תשלום ${input.sequence} מתוך ${input.total}: ${formatMoney(input.amount, input.currency)}`,
    `מועד: ${formatDate(input.dueDate)}`,
  ].join(NL);
}

export function paymentReceivedMessage(input: { childName: string; amount: number; currency: string; remaining: number }): string {
  return [
    CLUB_NAME,
    `התקבל תשלום עבור ${input.childName}`,
    '',
    `סכום: ${formatMoney(input.amount, input.currency)}`,
    `יתרה לתשלום: ${formatMoney(input.remaining, input.currency)}`,
    'תודה!',
  ].join(NL);
}

export function welcomeMessage(parentName: string): string {
  return `${CLUB_NAME}${NL}שלום ${parentName}, ברוכים הבאים!${NL}ניתן לצפות באימונים, במנויים ובתשלומים באזור האישי.`;
}

/**
 * The instant acknowledgement a parent gets when they message the club's
 * WhatsApp number (only when MESSAGE_CHANNEL=whatsapp).
 */
export function autoReplyMessage(contact?: string): string {
  const lines = [CLUB_NAME, 'קיבלנו את ההודעה שלך — נחזור אליך בהקדם.'];
  if (contact) lines.push(`דחוף? ${contact}`);
  return lines.join(NL);
}

/// Told to the club, not to a parent: someone has written in.
export function replyAlertMessage(input: { fromLabel: string; preview: string }): string {
  return [CLUB_NAME, `הודעה חדשה מ-${input.fromLabel}:`, `"${input.preview}"`, 'להשיב: מסך ההודעות בפאנל הניהול.'].join(NL);
}

/**
 * An admin's own words, framed with the club's name and a heading.
 *
 * WhatsApp template variable: {{1}} the message.
 */
export function directMessage(text: string): string {
  return [CLUB_NAME, 'הודעה מהמועדון', '', text].join(NL);
}

/**
 * Asks a family to fill in the registration form, with a link straight to it.
 * One message names every child of theirs still missing the form.
 */
export function formReminderMessage(input: { parentName: string; childNames: string[]; season: string; url: string }): string {
  return [
    `שלום ${input.parentName},`,
    `נא למלא את טופס הרישום האישי לעונת ${input.season} עבור: ${input.childNames.join(', ')}.`,
    `למילוי הטופס: ${input.url}`,
  ].join(NL);
}

/**
 * Notice that a receipt was issued, with a link to the receipt page.
 *
 * WhatsApp template variable order: {{1}} receipt number, {{2}} who paid,
 * {{3}} amount, {{4}} method, {{5}} the payment id.
 */
export function receiptNoticeMessage(input: {
  parentName: string;
  childName: string;
  amount: number;
  currency: string;
  method: string;
  receiptNumber?: string | null;
  receiptUrl: string;
}): string {
  return [
    CLUB_NAME,
    `קבלה מס׳ ${input.receiptNumber || '—'} — ${input.childName}`,
    '',
    `נתקבל מאת: ${input.parentName}`,
    `סכום: ${formatMoney(input.amount, input.currency)} — ${paymentMethodLabel(input.method)}`,
    `לצפייה בקבלה: ${input.receiptUrl}`,
  ].join(NL);
}

/// The amount as the receipt template's {{3}}.
export function receiptNoticeAmount(amount: number, currency: string): string {
  return formatMoney(amount, currency);
}

/**
 * How a payment was made. Shared by the receipt page, the receipt email and
 * the notice, so a family sees the same word everywhere.
 */
const PAYMENT_METHODS: Record<string, string> = {
  CASH: 'מזומן',
  CHECK: 'צ׳ק',
  CREDIT_CARD: 'כרטיס אשראי',
  BANK_TRANSFER: 'העברה בנקאית',
  MASLAKA: 'מסלקה',
  OTHER: 'אחר',
};

export function paymentMethodLabel(method: string): string {
  return PAYMENT_METHODS[method] ?? method;
}

// ---------------------------------------------------------------------------
// Self-registration
// ---------------------------------------------------------------------------

function kids(count: number): string {
  return count === 1 ? 'ילד/ה אחד/ת' : `${count} ילדים`;
}

/**
 * Sent the moment a family signs itself up.
 *
 * Careful not to say "welcome" — nothing has been agreed yet. It confirms
 * receipt and says what happens next, which is all that is true.
 */
export function registrationReceivedMessage(parentName: string, childCount: number): string {
  return [
    CLUB_NAME,
    'קיבלנו את בקשת ההרשמה שלכם',
    '',
    `שלום ${parentName}, קיבלנו את בקשת ההרשמה שלכם (${kids(childCount)}).`,
    'הבקשה ממתינה לאישור המועדון, ונעדכן אתכם במייל ברגע שתיבדק.',
  ].join(NL);
}

/// What the club is told when someone signs up. Short on purpose: it exists
/// to get an admin to the review screen.
export function registrationAlertMessage(label: string, childCount: number, sportName?: string | null): string {
  return [
    CLUB_NAME,
    `בקשת הרשמה חדשה${sportName ? ` — ${sportName}` : ''}`,
    '',
    `${label}, ${kids(childCount)}.`,
    'לאישור או דחייה: ניהול ← בקשות הרשמה.',
  ].join(NL);
}

/**
 * Told to the club: a family added a child whose name is already on file in
 * another family — usually the imported copy under a stand-in guardian.
 */
export function duplicateChildAlertMessage(input: { childName: string; addedBy: string; existingFamilies: string[] }): string {
  return [
    CLUB_NAME,
    `ייתכן שילד נרשם פעמיים: ${input.childName}`,
    '',
    `נוסף עכשיו על ידי ${input.addedBy}, וכבר קיים במשפחה: ${input.existingFamilies.join(', ')}.`,
    'אם זה אותו ילד: ניהול ← הורים ← עריכת המשפחה ← קישור ילד קיים, ואז למחוק את העותק החדש.',
  ].join(NL);
}

/**
 * The club's answer, either way. A decline carries the reason when there is
 * one, so the family does not have to ring to ask.
 */
export function registrationDecidedMessage(parentName: string, approved: boolean, reason: string | null): string {
  if (approved) {
    return [
      CLUB_NAME,
      'בקשת ההרשמה אושרה — ברוכים הבאים!',
      '',
      `שלום ${parentName}, בקשת ההרשמה שלכם אושרה.`,
      'ניתן להיכנס לאזור האישי ולראות את האימונים והתשלומים.',
    ].join(NL);
  }
  return [
    CLUB_NAME,
    'עדכון לגבי בקשת ההרשמה',
    '',
    `שלום ${parentName}, בקשת ההרשמה לא אושרה כעת.`,
    ...(reason ? [`סיבה: ${reason}`] : []),
    'נשמח לעמוד לרשותכם בכל שאלה.',
  ].join(NL);
}

/**
 * Squeezes a message into something a WhatsApp template variable will accept.
 *
 * Meta refuses a variable containing a newline, a tab, or a run of more than
 * four spaces, and Twilio reports it as 21656, "The ContentVariables
 * Parameter is invalid". Every registration alert failed that way: the text
 * read perfectly well as a message body and was illegal as a variable.
 *
 * The line breaks become a middle dot rather than a space so the parts stay
 * readable as separate thoughts once they are on one line.
 */
export function asTemplateVariable(text: string): string {
  return (
    text
      // Trimmed before the swap, not after: a trailing newline would
      // otherwise become a dot that trim() can no longer see.
      .trim()
      .replace(/[\r\n\t]+/g, ' · ')
      .replace(/ {2,}/g, ' ')
      .replace(/(?: · )+/g, ' · ')
      .replace(/^(?: ?· ?)+|(?: ?· ?)+$/g, '')
      .trim()
  );
}
