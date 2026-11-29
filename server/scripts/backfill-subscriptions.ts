import { PrismaClient } from '@prisma/client';

/*
 * The config refuses to load with OTP_DEV_MODE on against a remote database,
 * because dev mode hands login codes back in API responses. This process
 * serves no API and issues no codes, and a maintenance script should not
 * require editing .env to run, so it is turned off here — for this process
 * only — before the service that reads the config is loaded.
 *
 * Hence the dynamic import inside main(): a static one is hoisted above this
 * line, and a top-level await will not compile to the CommonJS these scripts
 * are transpiled to.
 */
process.env.OTP_DEV_MODE = 'false';

/**
 * Opens a subscription for any child who is on a team without one.
 *
 * A child with no subscription owes nothing, so they do not appear in the
 * finance screen at all — not as unpaid, not as anything. That is how two
 * approved children came to be training for free without it showing
 * anywhere. The approval path no longer creates that state; this clears up
 * the rows it already made.
 *
 * Safe to re-run: it only looks at enrolments that have no subscription, and
 * createSubscriptionForChild is the same call the admin screens use, so the
 * result is a family indistinguishable from a typed-in one.
 *
 *   npm run fix:subscriptions -w server            # report only
 *   npm run fix:subscriptions -w server -- --apply # actually create them
 */

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');

async function main() {
  const { createSubscriptionForChild } = await import('../src/services/subscriptions');

  const orphans = await prisma.enrollment.findMany({
    where: {
      status: { in: ['ACTIVE', 'PENDING'] },
      subscription: null,
      // A child the club removed is not owed a subscription.
      child: { deletedAt: null, isActive: true },
    },
    select: {
      id: true,
      status: true,
      seasonId: true,
      groupId: true,
      child: { select: { id: true, firstName: true, lastName: true } },
      group: { select: { nameHe: true } },
    },
  });

  if (orphans.length === 0) {
    console.log('\nEvery child on a team has a subscription. Nothing to do.\n');
    return;
  }

  console.log(`\n${orphans.length} child(ren) on a team with no subscription:\n`);
  for (const row of orphans) {
    console.log(`  ${row.status.padEnd(8)} ${row.child.firstName} ${row.child.lastName} — ${row.group.nameHe}`);
  }

  if (!APPLY) {
    console.log('\nRe-run with --apply to open their subscriptions.\n');
    return;
  }

  console.log('');
  let done = 0;
  for (const row of orphans) {
    try {
      const { subscription } = await createSubscriptionForChild({
        childId: row.child.id,
        groupId: row.groupId,
        seasonId: row.seasonId,
        plan: 'INSTALLMENTS',
      });
      done += 1;
      console.log(
        `  ok  ${row.child.firstName} ${row.child.lastName} — ${subscription.totalAmount} ` +
          `in ${subscription.installments.length} instalment(s)`
      );
    } catch (err) {
      // One child's failure is not the next child's problem.
      console.error(`  !!  ${row.child.firstName} ${row.child.lastName}:`, err instanceof Error ? err.message : err);
    }
  }

  console.log(`\n${done}/${orphans.length} subscription(s) created.\n`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
