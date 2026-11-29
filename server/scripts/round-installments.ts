import { PrismaClient } from '@prisma/client';

/**
 * Rounds instalment amounts to whole shekels.
 *
 * Schedules were built by dividing the total by the number of dates, so a
 * 2,250 subscription came out as 562.50 four times and a corrected one as
 * 458.33, 708.34, 708.33. Nobody hands over half a shekel at a counter, and
 * a parent checking the figures on a phone should not have to.
 *
 * What is already settled is left alone — its face value is what a receipt
 * was issued against. The rest of the total is re-divided across the dates
 * still open, each absorbing whatever has already been paid against it, so
 * the subscription still adds up to exactly its total and nobody's balance
 * moves by a shekel.
 *
 *   npm run fix:round-installments -w server            # report only
 *   npm run fix:round-installments -w server -- --apply # actually round them
 */

// See the other maintenance scripts: the config refuses to load with dev OTP
// mode against a remote database, and nothing here serves an API.
process.env.OTP_DEV_MODE = 'false';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const n = (v: unknown) => Number(v);
const r2 = (v: number) => Math.round(v * 100) / 100;

async function main() {
  const { splitWholeShekels, deriveInstallmentStatus, syncSubscriptionStatus } = await import(
    '../src/services/billing'
  );

  const subscriptions = await prisma.subscription.findMany({
    where: { status: { not: 'CANCELLED' }, installments: { some: {} } },
    select: {
      id: true,
      totalAmount: true,
      child: { select: { firstName: true, lastName: true, parent: { select: { fullName: true } } } },
      installments: {
        where: { status: { not: 'CANCELLED' } },
        orderBy: { sequence: 'asc' },
        select: { id: true, sequence: true, amount: true, paidAmount: true, dueDate: true },
      },
    },
  });

  let touched = 0;

  for (const sub of subscriptions) {
    if (sub.installments.every((i) => Number.isInteger(n(i.amount)))) continue;

    /*
     * The total is re-divided across the same dates, and nothing else moves.
     *
     * Every subscription total in the club is a whole number, so dividing it
     * into whole shekels leaves no fraction anywhere. No payment is touched
     * and no date changes; only the face value of each instalment does.
     *
     * An instalment already settled is held down to the whole shekels that
     * were actually paid, and the shekel that frees up goes to the dates
     * still open. Rounding it up instead would turn a receipted payment of
     * 562.50 into an instalment of 563 owing fifty agorot — a debt invented
     * by arithmetic, which is the one thing a rounding job must not do.
     */
    const settled = sub.installments.filter((i) => n(i.paidAmount) >= n(i.amount) - 0.001);
    const open = sub.installments.filter((i) => !settled.includes(i));

    if (open.length === 0) {
      console.log(`  (skipped) ${sub.child.firstName} ${sub.child.lastName}: every instalment is settled`);
      continue;
    }

    const held = new Map(settled.map((i) => [i.id, Math.floor(n(i.paidAmount))]));
    const heldTotal = [...held.values()].reduce((a, b) => a + b, 0);
    const shares = splitWholeShekels(r2(n(sub.totalAmount) - heldTotal), open.length);

    let next = 0;
    const changes = sub.installments.map((inst) => ({
      inst,
      amount: held.has(inst.id) ? held.get(inst.id)! : shares[next++],
    }));

    const before = sub.installments.map((i) => n(i.amount)).join(', ');
    const after = changes.map((c) => c.amount).join(', ');
    if (before === after) continue;

    touched += 1;
    console.log(`  ${sub.child.parent.fullName} — ${sub.child.firstName} ${sub.child.lastName} (${n(sub.totalAmount)})`);
    console.log(`      ${before}`);
    console.log(`   -> ${after}`);
    // Nothing settled may come back owing; if it ever did, say so loudly
    // rather than let a receipted payment turn into a debt.
    for (const c of changes) {
      if (n(c.inst.paidAmount) >= n(c.inst.amount) - 0.001 && n(c.inst.paidAmount) < c.amount - 0.001) {
        console.log(`      !! instalment ${c.inst.sequence} would come back owing ${r2(c.amount - n(c.inst.paidAmount))}`);
      }
    }

    if (!APPLY) continue;

    await prisma.$transaction(
      changes.map((c) =>
        prisma.installment.update({
          where: { id: c.inst.id },
          data: {
            amount: c.amount,
            status: deriveInstallmentStatus(c.amount, n(c.inst.paidAmount), c.inst.dueDate),
          },
        })
      )
    );
    await syncSubscriptionStatus(sub.id);
  }

  if (touched === 0) {
    console.log('\nEvery instalment is already a whole number of shekels.\n');
    return;
  }
  console.log(`\n${touched} subscription(s)${APPLY ? ' rounded.' : ' to round. Re-run with --apply.'}\n`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
