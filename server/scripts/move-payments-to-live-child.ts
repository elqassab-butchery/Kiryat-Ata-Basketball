import { PrismaClient } from '@prisma/client';

/**
 * Moves money recorded against a removed child onto the live record of the
 * same child.
 *
 * Families turn up twice: entered once from the paper lists and again when
 * they register, or typed in twice by mistake. The club deletes the
 * duplicate, but a payment already recorded against it stays there — so the
 * copy nobody can see holds the money, and the copy the family does see says
 * they have paid less than they have.
 *
 * Only the unambiguous case is moved: a removed child whose family has
 * exactly one live child with the same first and last name, holding exactly
 * one live subscription in the same season. Anything else is printed and
 * left alone, because guessing which child a payment belongs to is the one
 * mistake that cannot be undone from the outside.
 *
 * Both subscriptions are then reallocated from their own payments rather
 * than patched by hand, so each instalment's paid amount and status come out
 * the same as if the payment had been recorded there in the first place.
 *
 *   npm run fix:orphan-payments -w server            # report only
 *   npm run fix:orphan-payments -w server -- --apply # actually move them
 */

// See the other maintenance scripts: the config refuses to load with dev OTP
// mode against a remote database, and nothing here serves an API.
process.env.OTP_DEV_MODE = 'false';

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const money = (v: unknown) => Number(v);

interface Move {
  paymentIds: string[];
  amount: number;
  from: string;
  to: string;
  label: string;
}

async function main() {
  const { applyPaymentToInstallments, deriveInstallmentStatus } = await import('../src/services/billing');

  const removed = await prisma.child.findMany({
    where: { deletedAt: { not: null } },
    select: {
      id: true, firstName: true, lastName: true, parentId: true,
      parent: { select: { fullName: true } },
      subscriptions: {
        select: {
          id: true, seasonId: true,
          payments: { where: { status: 'COMPLETED' }, select: { id: true, amount: true } },
        },
      },
    },
  });

  const moves: Move[] = [];
  const skipped: string[] = [];

  for (const child of removed) {
    for (const dead of child.subscriptions) {
      if (dead.payments.length === 0) continue;

      const who = `${child.parent.fullName} — ${child.firstName} ${child.lastName}`;
      const amount = dead.payments.reduce((a, p) => a + money(p.amount), 0);

      const twins = await prisma.child.findMany({
        where: {
          parentId: child.parentId,
          deletedAt: null,
          firstName: child.firstName,
          lastName: child.lastName,
        },
        select: {
          id: true,
          subscriptions: { where: { status: { not: 'CANCELLED' }, seasonId: dead.seasonId }, select: { id: true } },
        },
      });

      const targets = twins.flatMap((t) => t.subscriptions);
      if (twins.length !== 1 || targets.length !== 1) {
        skipped.push(
          `${who}: ${amount} — ${twins.length} live child(ren) of that name, ${targets.length} matching subscription(s)`
        );
        continue;
      }

      moves.push({ paymentIds: dead.payments.map((p) => p.id), amount, from: dead.id, to: targets[0].id, label: who });
    }
  }

  if (skipped.length > 0) {
    console.log('\nLeft alone — not a single obvious destination:');
    for (const s of skipped) console.log(`  ${s}`);
  }

  if (moves.length === 0) {
    console.log('\nNo money is stranded on a removed child. Nothing to do.\n');
    return;
  }

  console.log(`\n${moves.length} payment group(s) to move:\n`);
  for (const m of moves) console.log(`  ${m.label}: ${m.amount} (${m.paymentIds.length} payment(s))`);

  if (!APPLY) {
    console.log('\nRe-run with --apply to move them.\n');
    return;
  }

  /// Rebuilds a subscription's instalments from the payments it actually
  /// holds, so neither side is left carrying a number from before the move.
  const reallocate = async (subscriptionId: string) => {
    const installments = await prisma.installment.findMany({
      // Not the cancelled ones: an instalment the club wrote off is a
      // decision, and recomputing its status from the money would quietly
      // put it back on the family's bill.
      where: { subscriptionId, status: { not: 'CANCELLED' } },
      select: { id: true, amount: true, dueDate: true },
    });

    for (const i of installments) {
      await prisma.installment.update({
        where: { id: i.id },
        data: { paidAmount: 0, paidAt: null, status: deriveInstallmentStatus(money(i.amount), 0, i.dueDate) },
      });
    }

    const paid = await prisma.payment.aggregate({
      where: { subscriptionId, status: 'COMPLETED' },
      _sum: { amount: true },
    });

    await applyPaymentToInstallments(subscriptionId, money(paid._sum.amount ?? 0));
  };

  console.log('');
  for (const m of moves) {
    // installmentId cleared: it points at an instalment of the subscription
    // being left, and reallocate below decides where the money lands now.
    await prisma.payment.updateMany({
      where: { id: { in: m.paymentIds } },
      data: { subscriptionId: m.to, installmentId: null },
    });

    await reallocate(m.from);
    await reallocate(m.to);

    console.log(`  moved ${m.amount} — ${m.label}`);
  }

  console.log(`\n${moves.length} payment group(s) moved onto the live record.\n`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
