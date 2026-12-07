import { createApp } from './app';
import { env } from './env';
import { disconnectPrisma, prisma } from './prisma';
import { markOverdueInstallments } from './services/billing';
import { purgeExpiredOtps } from './services/otp';
import { sendDuePaymentReminders } from './services/reminders';
import { drainOutbox } from './services/outbox';
import { runDailyDigestIfDue, runMonthlyBackupIfDue } from './services/digest';
import { syncLeagueGamesIfDue } from './services/league';
import { ensureDemoPayrollHistory, ensureDemoScores, ensureTestCoach, ensureTestPlayer, seedDemoGamesOnce } from './services/demo-games';
import { ensureDemoSignedForms } from './services/demo-forms';
import { ensureClubAdmins } from './services/club-admins';
import { ensureDemoFitness } from './services/demo-fitness';

const app = createApp();

async function main() {
  // Fail fast with a clear message rather than on the first request.
  try {
    await prisma.$connect();
  } catch (err) {
    console.error('\nCould not connect to the database.');
    console.error('Check DATABASE_URL in server/.env — see README.md for the Neon setup steps.\n');
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }

  const server = app.listen(env.PORT, () => {
    console.log('');
    console.log(`  Ironi Kiryat Ata API`);
    console.log(`  http://localhost:${env.PORT}/api/health`);
    console.log(`  env       ${env.NODE_ENV}`);
    console.log(`  channel   ${env.MESSAGE_CHANNEL} — login codes and club messages go by ${env.emailChannel ? 'email' : 'WhatsApp'}`);
    if (!env.emailChannel) console.log(`  whatsapp  ${env.twilioEnabled ? 'Twilio (live)' : 'simulated — messages print to this console'}`);
    console.log(
      `  email     ${
        env.RESEND_API_KEY
          ? 'Resend (HTTPS)'
          : env.BREVO_API_KEY
            ? 'Brevo (HTTPS)'
            : env.emailEnabled
              ? `SMTP via ${env.SMTP_HOST}`
              : 'simulated — nothing is actually sent'
      }`
    );
    if (env.emailEnabled) {
      const from = env.MAIL_FROM || env.SMTP_FROM || env.SMTP_USER;
      console.log(`  sender    ${from ?? '!! MAIL_FROM is not set — email will be refused'}`);
    }
    console.log(`  payments  ${env.PAYMENT_PROVIDER}`);
    if (env.OTP_DEV_MODE) console.log(`  otp       dev mode — codes are returned by the API and printed here`);
    if (env.DEMO_MODE) console.warn(`  otp       DEMO MODE — login codes are shown on screen to anyone. Not for real families.`);

    /*
     * Say it loudly in production.
     *
     * Without SMTP every email is "sent" to the console and the log records
     * it as SENT, which is how seventy of them — receipts, reply alerts, and
     * the first registration alert — were quietly discarded over a month
     * while the admin screen showed them as delivered.
     */
    if (env.isProd && !env.emailEnabled) {
      console.warn('');
      console.warn('  !! EMAIL IS NOT CONFIGURED. Every email is discarded.');
      console.warn('  !! Set RESEND_API_KEY or BREVO_API_KEY to turn it on.');
      console.warn('  !! (SMTP also works, on a host that does not block it.)');
    }

    console.log('');

    // The club's named admins (see club-admins.ts) — on every start, demo or not.
    void ensureClubAdmins().catch((err) => console.error('[admins] failed', err));

    // The demo site's games and rides, filled in once (see demo-games.ts).
    if (env.DEMO_MODE) void seedDemoGamesOnce().catch((err) => console.error('[demo] games failed', err));
    // A coach account to try the coach's side with (050-444-0000).
    if (env.DEMO_MODE) {
      void ensureTestCoach()
        .then(() => ensureTestPlayer())
        .then(() => ensureDemoPayrollHistory())
        // Signed registration forms, with drawn signatures (see demo-forms.ts).
        .then(() => ensureDemoSignedForms())
        // Results for the demo games already played.
        .then(() => ensureDemoScores())
        // Four rounds of physical measurements per player (see demo-fitness.ts).
        .then(() => ensureDemoFitness())
        .then((fit) => {
          if (fit.tests) console.log(`[demo] fitness: ${fit.tests} tests for ${fit.players} players`);
        })
        .catch((err) => console.error('[demo] test coach/player failed', err));
    }
  });

  // Light housekeeping. A real cron is overkill for a club this size.
  // Light housekeeping plus the automatic payment reminders. The reminder job
  // is safe to run hourly: it refuses to message the same family twice inside
  // its own quiet period, so the cadence here only affects how promptly a
  // newly-due instalment is picked up.
  const runJobs = async () => {
    try {
      await markOverdueInstallments();
      await purgeExpiredOtps();

      // Payment reminders cost money per message, so nothing sends them on a
      // timer unless the club has explicitly asked for that. Marking
      // instalments overdue above still runs — that only moves a status, and
      // the finance screen needs it to be right.
      /*
       * The club's day, read back to the club.
       *
       * Checked every hour rather than scheduled for eleven: the instance
       * can be asleep or mid-deploy at any given minute, and the check knows
       * both when the day is done and when yesterday's never went out.
       */
      const digest = await runDailyDigestIfDue();
      if (digest.sent) console.log('[cron] daily summary sent to the club');

      // Once a month, the whole club as a spreadsheet. Checked on the same
      // hourly tick, and it sends on the second if the first went by with
      // the instance asleep.
      const backup = await runMonthlyBackupIfDue();
      if (backup.sent) console.log('[cron] monthly backup sent to the club');

      // The teams' league fixtures, copied in from the association's site.
      // Its own try: the site being down must not stop the reminders below.
      try {
        const league = await syncLeagueGamesIfDue();
        if (league && (league.created || league.updated || league.removed || league.errors.length)) {
          console.log('[cron] league games', league);
        }
      } catch (err) {
        console.error('[cron] league sync failed', err);
      }

      if (env.PAYMENT_REMINDERS_AUTO) {
        const reminders = await sendDuePaymentReminders();
        if (reminders.sent > 0) {
          console.log(`[cron] payment reminders sent: ${reminders.sent} (skipped ${reminders.skipped})`);
        }
      }
    } catch (err) {
      console.error('[cron] job failed', err);
    }
  };

  const hourly = setInterval(() => void runJobs(), 60 * 60 * 1000);

  /*
   * The outbox drain, on a much faster clock than the hourly jobs.
   *
   * A club-wide announcement queues several hundred messages and returns
   * immediately; this is what actually sends them, in chunks, so no single
   * pass can outlive the interval. Guarded by a flag rather than relying on
   * timing: a slow Twilio response must not start a second pass over rows the
   * first one is still working through.
   *
   * On Render's free tier the instance sleeps when idle, and a sleeping
   * instance drains nothing — queued messages wait for the next request to
   * wake it. Anyone using the app wakes it, the admin who just pressed send
   * included, so in practice a fan-out starts moving at once. Guaranteed
   * timing needs an instance that stays up.
   */
  let draining = false;
  const drain = setInterval(() => {
    if (draining) return;
    draining = true;

    void drainOutbox()
      .then((result) => {
        if (result.sent > 0 || result.failed > 0) {
          console.log(`[outbox] sent ${result.sent}, failed ${result.failed}, ${result.remaining} left`);
        }
      })
      .catch((err) => console.error('[outbox] drain failed', err))
      .finally(() => {
        draining = false;
      });
  }, 20 * 1000);

  /*
   * Keeping the instance awake.
   *
   * Render's free tier stops a service after about fifteen minutes with no
   * inbound request, and the next visitor pays for it: a cold start is the
   * better part of a minute staring at a blank screen, which on a quiet
   * weekday evening is most of the people who open the app. A request the
   * service makes to itself is still an inbound request, so this ticks under
   * that timeout and the instance never goes idle in the first place. The free
   * tier's 750 monthly instance-hours cover a month of one service staying up.
   *
   * Be clear about what this cannot do: it is not a monitor. Once the instance
   * is actually asleep there is no code of ours left running to send anything,
   * so it cannot wake itself — after a deploy gap or a crash the first real
   * visitor still waits. It also cannot tell anyone the service is down. Both
   * of those want a pinger that lives somewhere else; this only keeps a
   * service that is already up from drifting off between visitors, which is
   * the case that was actually hurting people.
   */
  const keepAwake = startKeepAwake();

  const shutdown = async (signal: string) => {
    console.log(`\n${signal} received, shutting down.`);
    clearInterval(hourly);
    clearInterval(drain);
    if (keepAwake) clearInterval(keepAwake);
    server.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

/// Comfortably under Render's ~15 minute idle timeout, with enough room that
/// one lost ping does not let the instance slip past it.
const KEEP_AWAKE_MINUTES = 10;

function startKeepAwake(): NodeJS.Timeout | null {
  // Pointless off a hosted instance: nothing puts a laptop's dev server to
  // sleep, and a test run has no business making network calls.
  if (env.NODE_ENV !== 'production') return null;

  // RENDER_EXTERNAL_URL is where this normally comes from, so the common case
  // needs no configuration at all. TWILIO_WEBHOOK_BASE_URL is the same origin
  // by definition — it is what Twilio was told to call — so it serves as a
  // last resort before giving up.
  //
  // Trimmed before the choice, not after: an override set to a stray space is
  // still truthy, so trimming afterwards would let it win and then collapse to
  // nothing, turning a typo into a silently sleeping service.
  const base = [env.PUBLIC_API_URL, env.RENDER_EXTERNAL_URL, env.TWILIO_WEBHOOK_BASE_URL]
    .map((value) => (value ?? '').trim().replace(/\/+$/, ''))
    .find((value) => value.length > 0);

  if (!base || /localhost|127\.0\.0\.1/.test(base)) {
    console.warn('[keep-awake] no public URL to ping — the instance will sleep when idle');
    return null;
  }

  const url = `${base}/api/health`;

  const ping = async () => {
    try {
      // The health route is cheap and touches no database, so a request every
      // ten minutes costs nothing worth measuring. Given a deadline rather
      // than left to hang: a stuck request would hold a socket until the next
      // tick and then overlap with it.
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) console.warn(`[keep-awake] ${url} answered ${response.status}`);
    } catch (err) {
      // Worth a line, never worth crashing over: a failed self-ping costs at
      // most one visitor a cold start.
      console.warn(`[keep-awake] could not reach ${url}:`, err instanceof Error ? err.message : err);
    }
  };

  console.log(`  awake     pinging ${url} every ${KEEP_AWAKE_MINUTES}m`);

  return setInterval(() => void ping(), KEEP_AWAKE_MINUTES * 60 * 1000);
}

void main();
