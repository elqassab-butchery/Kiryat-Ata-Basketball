import { env } from '../env';
import { prisma } from '../prisma';
import { round2, toNumber } from '../lib/serialize';
import { paymentReminderMessage } from './messages';
import { sendWhatsApp } from './whatsapp';

/**
 * Automatic payment reminders.
 *
 * Runs on a timer from index.ts. A family is reminded when an instalment falls
 * due in the next few days, and again once it is overdue — but never twice for
 * the same instalment on the same day, which is what the NotificationLog check
 * below guarantees. Without that, a restart loop would spam every parent.
 */

/// How many days before the due date the first reminder goes out.
const DAYS_BEFORE_DUE = 3;

/// Once overdue, remind at most this often.
const OVERDUE_REPEAT_DAYS = 7;

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export interface ReminderRun {
  candidates: number;
  sent: number;
  skipped: number;
  failed: number;
}

export async function sendDuePaymentReminders(now = new Date()): Promise<ReminderRun> {
  const today = startOfToday();
  const horizon = new Date(today.getTime() + DAYS_BEFORE_DUE * 24 * 60 * 60 * 1000);

  const installments = await prisma.installment.findMany({
    where: {
      status: { in: ['PENDING', 'OVERDUE', 'PARTIALLY_PAID'] },
      dueDate: { lte: horizon },
      subscription: { status: { not: 'CANCELLED' } },
    },
    include: {
      subscription: {
        include: {
          child: { include: { parent: true } },
          installments: { select: { id: true } },
        },
      },
    },
  });

  const run: ReminderRun = { candidates: installments.length, sent: 0, skipped: 0, failed: 0 };

  for (const installment of installments) {
    const parent = installment.subscription.child.parent;
    if (!parent.isActive) {
      run.skipped += 1;
      continue;
    }

    const isOverdue = installment.dueDate < today;

    // Quiet period: daily for an upcoming payment would be nagging, so an
    // overdue instalment is chased weekly and an upcoming one only once.
    const since = new Date(
      now.getTime() - (isOverdue ? OVERDUE_REPEAT_DAYS : DAYS_BEFORE_DUE + 1) * 24 * 60 * 60 * 1000
    );

    const alreadySent = await prisma.notificationLog.count({
      where: {
        userId: parent.id,
        template: 'payment_reminder',
        status: { in: ['SENT', 'DELIVERED'] },
        createdAt: { gte: since },
      },
    });

    if (alreadySent > 0) {
      run.skipped += 1;
      continue;
    }

    const childName = `${installment.subscription.child.firstName} ${installment.subscription.child.lastName}`;
    const amount = round2(toNumber(installment.amount) - toNumber(installment.paidAmount));
    const due = installment.dueDate;
    const dueLabel = `${String(due.getDate()).padStart(2, '0')}/${String(due.getMonth() + 1).padStart(2, '0')}/${due.getFullYear()}`;

    const result = await sendWhatsApp({
      to: parent.phone,
      userId: parent.id,
      template: 'payment_reminder',
      body: paymentReminderMessage(
        {
          childName,
          amount,
          currency: installment.subscription.currency,
          dueDate: due,
          sequence: installment.sequence,
          total: installment.subscription.installments.length,
        }
      ),
      contentSid: env.TWILIO_REMINDER_TEMPLATE_SID || undefined,
      // {{1}} child, {{2}} amount, {{3}} due date.
      contentVariables: env.TWILIO_REMINDER_TEMPLATE_SID
        ? {
            '1': childName,
            '2': `${amount.toFixed(2)} ${installment.subscription.currency}`,
            '3': dueLabel,
          }
        : undefined,
    });

    if (result.ok) run.sent += 1;
    else run.failed += 1;
  }

  return run;
}
