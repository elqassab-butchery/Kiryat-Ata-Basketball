import { PrismaClient } from '@prisma/client';

/**
 * Moves every instalment onto the club's four payment dates.
 *
 * Due dates used to be counted forward from whenever each family happened to
 * join, so no two families owed money on the same day — 410 instalments on
 * 410 different dates — and nobody could say when the club's money was due.
 * New subscriptions now use the club calendar; this moves the ones already
 * on the books.
 *
 * Paid instalments are moved too. The date is what the schedule says, not a
 * record of when money arrived — that is the payment's own date, and nothing
 * here touches it.
 *
 *   npm run fix:due-dates -w server            # report only
 *   npm run fix:due-dates -w server -- --apply # actually move them
 */

// See scripts/backfill-subscriptions.ts: the config refuses to load with dev
// OTP mode against a remote database, and this script serves no API.
process.env.OTP_DEV_MODE = 'false';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');

const iso = (d: Date) => d.toISOString().slice(0, 10);

async function main() {
  const { clubDueDates } = await import('../src/services/billing');

  const subscriptions = await prisma.subscription.findMany({
    where: { status: { not: 'CANCELLED' } },
    select: {
      id: true,
      season: { select: { nameHe: true, startDate: true } },
      pricePlan: { select: { installmentIntervalMonths: true } },
      installments: { select: { id: true, sequence: true, dueDate: true, status: true }, orderBy: { sequence: 'asc' } },
      child: { select: { firstName: true, lastName: true } },
    },
  });

  const moves: { id: string; from: Date; to: Date; paid: boolean }[] = [];
  /// Instalments past the fourth, which the club calendar does not describe.
  const extras: string[] = [];

  for (const sub of subscriptions) {
    const calendar = clubDueDates(sub.season.startDate);

    for (const inst of sub.installments) {
      const index = inst.sequence - 1;

      /*
       * Left exactly where it is.
       *
       * The club collects on four dates. Anything after the fourth is a
       * one-off an admin added to one family's schedule — a top-up to reach
       * the right total, already paid on the day it says. Moving it onto a
       * calendar it was never part of would rewrite that history and push a
       * settled payment into next year.
       */
      if (index >= calendar.length) {
        extras.push(
          `${sub.child.firstName} ${sub.child.lastName} #${inst.sequence} (${iso(inst.dueDate)}, ${inst.status})`
        );
        continue;
      }

      const target = calendar[index];
      if (iso(inst.dueDate) === iso(target)) continue;
      moves.push({
        id: inst.id,
        from: inst.dueDate,
        to: target,
        paid: inst.status === 'PAID' || inst.status === 'PARTIALLY_PAID',
      });
    }
  }

  if (moves.length === 0) {
    console.log('\nEvery instalment is already on the club calendar. Nothing to do.\n');
    return;
  }

  // Grouped by where they land, which is the whole point of the change.
  const byTarget = new Map<string, number>();
  for (const m of moves) byTarget.set(iso(m.to), (byTarget.get(iso(m.to)) ?? 0) + 1);

  console.log(`\n${moves.length} instalment(s) to move, across ${subscriptions.length} subscription(s):\n`);
  for (const [date, count] of [...byTarget].sort()) console.log(`  -> ${date}   ${count}`);
  console.log(`\n  (${moves.filter((m) => m.paid).length} of them are already paid — only the date moves)`);

  if (extras.length > 0) {
    console.log(`\n  leaving ${extras.length} extra instalment(s) exactly where they are:`);
    for (const e of extras) console.log(`    ${e}`);
  }

  if (!APPLY) {
    console.log('\nRe-run with --apply to move them.\n');
    return;
  }

  /*
   * In chunks, not one transaction.
   *
   * Three hundred and fifty updates in a single transaction is a long-held
   * lock over a pooled connection, and the first attempt at this simply sat
   * there and changed nothing. Being interrupted half way is not a problem
   * worth a transaction for: each update is independent, and a re-run only
   * looks at instalments that are still on the wrong date, so stopping and
   * starting again costs nothing but the time already spent.
   *
   * One UPDATE per date instead of one per row — four statements rather than
   * three hundred.
   */
  const byDate = new Map<number, string[]>();
  for (const m of moves) {
    const key = m.to.getTime();
    byDate.set(key, [...(byDate.get(key) ?? []), m.id]);
  }

  let done = 0;
  for (const [time, ids] of byDate) {
    const due = new Date(time);
    const { count } = await prisma.installment.updateMany({
      where: { id: { in: ids } },
      data: { dueDate: due },
    });
    done += count;
    console.log(`  ${iso(due)}  ${count} moved`);
  }

  console.log(`\n${done} instalment(s) moved onto the club calendar.\n`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
