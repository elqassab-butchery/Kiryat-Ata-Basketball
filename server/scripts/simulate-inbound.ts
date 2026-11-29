/**
 * Pretends a parent has written to the club, so the inbox can be tested before
 * Twilio exists.
 *
 *   npm run sim:inbound -w server
 *   npm run sim:inbound -w server -- 0528184457 "מתי האימון הבא?"
 *
 * This POSTs the same form fields Twilio posts to /api/webhooks/twilio/inbound,
 * against the local dev server — so it exercises the real route, the real
 * signature middleware and the real handler, not a shortcut around them. The
 * signature check waves through unsigned requests only when Twilio is
 * unconfigured and NODE_ENV is not production, which is exactly this case; once
 * credentials are in place this script stops working, by design.
 *
 * Start the API first (npm run dev -w server).
 */
const [, , phoneArg, ...messageParts] = process.argv;

const PHONE = phoneArg || '0528184457';
const MESSAGE = messageParts.join(' ') || 'שלום, זו הודעת בדיקה מההורים.';
const BASE = process.env.SIM_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`;

/// Same normalisation the API uses, kept local so this script needs no imports
/// from src and can run against a server on another host.
function toE164(local: string): string {
  const digits = local.replace(/\D/g, '');
  if (local.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('0')) return `+972${digits.slice(1)}`;
  if (digits.startsWith('972')) return `+${digits}`;
  return `+972${digits}`;
}

async function main() {
  const from = toE164(PHONE);
  const url = `${BASE}/api/webhooks/twilio/inbound`;

  // A plausible Twilio message SID: the status-callback path keys on this, so
  // it is random rather than fixed.
  const sid = `SM${Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32)}`;

  const body = new URLSearchParams({
    From: `whatsapp:${from}`,
    To: 'whatsapp:+972545542444',
    Body: MESSAGE,
    MessageSid: sid,
    NumMedia: '0',
  });

  console.log('');
  console.log(`  POST ${url}`);
  console.log(`  from: ${from}`);
  console.log(`  body: ${MESSAGE}`);

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (err) {
    console.error(`\n  could not reach ${BASE} — is the API running? (npm run dev -w server)\n`);
    console.error(`  ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }

  console.log(`  -> ${response.status}`);

  if (response.status === 204) {
    console.log('');
    console.log('  Stored. Open the admin panel -> שיחות and the');
    console.log('  conversation is there. The auto-reply was written to the server');
    console.log('  console rather than sent, because Twilio is not configured.');
    console.log('');
    return;
  }

  if (response.status === 403) {
    console.log('');
    console.log('  Rejected as unsigned — which means Twilio IS configured now.');
    console.log('  Real messages arrive on their own; this script is no longer needed.');
    console.log('');
    return;
  }

  console.log(`\n  unexpected: ${await response.text()}\n`);
}

void main();
