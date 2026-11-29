import type { InstallmentStatus, PaymentPlan, PricePlan, SubscriptionStatus } from '@prisma/client';
import { prisma } from '../prisma';
import { ownChildren } from '../lib/scope';
import { round2, toNumber } from '../lib/serialize';

/**
 * All money rules live here.
 *
 *  - FULL         → one instalment, due immediately.
 *  - INSTALLMENTS → `installmentCount` payments, `installmentIntervalMonths`
 *                   apart (4 × 3 months = the quarterly plan the club wants).
 *
 * The registration fee rides on the first instalment; the sibling discount
 * applies from the second child in the same season onwards.
 */

export interface PricingBreakdown {
  baseAmount: number;
  discountAmount: number;
  surchargeAmount: number;
  registrationFee: number;
  totalAmount: number;
  currency: string;
  plan: PaymentPlan;
  installmentCount: number;
  siblingDiscountPercent: number;
  /// Flat sibling discount in ILS, when the plan uses one.
  siblingDiscountAmount: number;
  /// True when the discount was applied because the family already has a subscription.
  siblingDiscountApplied: boolean;
}

export interface ScheduledInstallment {
  sequence: number;
  dueDate: Date;
  amount: number;
}

/// Counts the family active subscriptions in a season, ignoring one being replaced.
async function countExistingSiblingSubscriptions(
  parentId: string,
  seasonId: string,
  excludeSubscriptionId?: string
): Promise<number> {
  return prisma.subscription.count({
    where: {
      seasonId,
      id: excludeSubscriptionId ? { not: excludeSubscriptionId } : undefined,
      status: { in: ['AWAITING_PAYMENT', 'ACTIVE', 'COMPLETED'] },
      // A removed child is not a sibling. Their row survives the deletion so
      // the club's books do, and counting it gave an only child a brother's
      // discount: one family was billed 2,000 instead of 2,500 because a
      // duplicate of the same boy was still on file.
      child: ownChildren(parentId),
    },
  });
}

export async function computePricing(params: {
  pricePlan: PricePlan;
  plan: PaymentPlan;
  parentId: string;
  seasonId: string;
  excludeSubscriptionId?: string;
  /// Set by the admin to override the computed discount (e.g. a hardship case).
  extraDiscount?: number;
}): Promise<PricingBreakdown> {
  const { pricePlan, plan, parentId, seasonId } = params;

  const baseAmount = toNumber(pricePlan.annualAmount);
  const registrationFee = toNumber(pricePlan.registrationFee);
  const siblingPercent = pricePlan.siblingDiscountPercent;
  const siblingFlat = toNumber(pricePlan.siblingDiscountAmount);

  const siblingCount = await countExistingSiblingSubscriptions(parentId, seasonId, params.excludeSubscriptionId);
  const hasSiblingRule = siblingFlat > 0 || siblingPercent > 0;
  const siblingDiscountApplied = hasSiblingRule && siblingCount > 0;

  // The club advertises a flat shekel discount (2,500 -> 2,000), so that wins
  // whenever it is set; the percentage is only a fallback.
  let discountAmount = 0;
  if (siblingDiscountApplied) {
    discountAmount = siblingFlat > 0 ? round2(siblingFlat) : round2((baseAmount * siblingPercent) / 100);
  }
  if (params.extraDiscount && params.extraDiscount > 0) {
    discountAmount = round2(discountAmount + params.extraDiscount);
  }
  // Never discount below zero.
  discountAmount = Math.min(discountAmount, baseAmount);

  const useInstallments = plan === 'INSTALLMENTS' && pricePlan.allowInstallments;
  const surchargeAmount = useInstallments ? toNumber(pricePlan.installmentSurcharge) : 0;

  const totalAmount = round2(baseAmount - discountAmount + surchargeAmount + registrationFee);

  return {
    baseAmount,
    discountAmount,
    surchargeAmount,
    registrationFee,
    totalAmount,
    currency: pricePlan.currency,
    plan: useInstallments ? 'INSTALLMENTS' : 'FULL',
    installmentCount: useInstallments ? Math.max(1, pricePlan.installmentCount) : 1,
    siblingDiscountPercent: siblingPercent,
    siblingDiscountAmount: siblingFlat,
    siblingDiscountApplied,
  };
}

/**
 * The brother/sister discount each subscription is entitled to, by id.
 *
 * The family's first subscription in a season pays the full price; every
 * later one gets the plan's sibling discount (the flat amount when set, else
 * the percentage). "Later" is by when it was opened, which is also how the
 * discount was decided at signup.
 *
 * Kept apart from the admin's own discount so the two add up rather than one
 * overwriting the other: the edit dialog used to show the combined figure, and
 * typing an extra 200 into it replaced a 500 sibling discount with 200.
 */
export async function siblingDiscounts(subscriptionIds: string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (subscriptionIds.length === 0) return result;

  const subs = await prisma.subscription.findMany({
    where: { id: { in: subscriptionIds } },
    select: { id: true, seasonId: true, createdAt: true, baseAmount: true, child: { select: { parentId: true } }, pricePlan: true },
  });

  const families = await prisma.subscription.findMany({
    where: {
      status: { in: ['AWAITING_PAYMENT', 'ACTIVE', 'COMPLETED'] },
      seasonId: { in: [...new Set(subs.map((s) => s.seasonId))] },
      // Live children only, for the same reason as the count above: a
      // removed duplicate is not an older brother.
      child: { parentId: { in: [...new Set(subs.map((s) => s.child.parentId))] }, deletedAt: null },
    },
    select: { id: true, seasonId: true, createdAt: true, child: { select: { parentId: true } } },
  });

  for (const sub of subs) {
    const flat = toNumber(sub.pricePlan.siblingDiscountAmount);
    const percent = sub.pricePlan.siblingDiscountPercent;
    const hasOlderSibling = families.some(
      (other) =>
        other.id !== sub.id &&
        other.seasonId === sub.seasonId &&
        other.child.parentId === sub.child.parentId &&
        other.createdAt < sub.createdAt
    );
    const amount = !hasOlderSibling ? 0 : flat > 0 ? flat : (toNumber(sub.baseAmount) * percent) / 100;
    result.set(sub.id, round2(amount));
  }
  return result;
}

/// Adds months without rolling over a short month (31 Jan + 1 month = 28/29 Feb).
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const targetDay = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() + months);
  const daysInTargetMonth = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(targetDay, daysInTargetMonth));
  return result;
}

/**
 * The club's payment calendar: the same four dates for every family.
 *
 * Dates used to be counted forward from whenever a family happened to join,
 * so no two families owed money on the same day and nobody could say when
 * the club's money was due. These are the dates the club actually collects
 * on, and a family that joins in February is simply behind on the first two
 * rather than being given a private schedule of their own.
 *
 * Day and month only; the year comes from the season.
 */
const CLUB_DUE_DATES = [
  { month: 10, day: 1, nextYear: false },
  { month: 12, day: 30, nextYear: false },
  { month: 3, day: 31, nextYear: true },
  { month: 7, day: 1, nextYear: true },
];

/**
 * Those four dates, for the season that starts on `seasonStart`.
 *
 * A club season runs from late summer into the following June, so October
 * and December fall in the year it opened and March and July in the year it
 * closes. Taken from July rather than January so a season opening in August
 * or September is read as that season's year, not the previous one's.
 */
export function clubDueDates(seasonStart: Date): Date[] {
  const openedIn = seasonStart.getUTCMonth() + 1 >= 7 ? seasonStart.getUTCFullYear() : seasonStart.getUTCFullYear() - 1;

  // UTC midnight: the stored instant is formatted in the reader's timezone,
  // and Israel is ahead of UTC, so this is the same calendar day everywhere
  // the club is read.
  return CLUB_DUE_DATES.map((d) => new Date(Date.UTC(openedIn + (d.nextYear ? 1 : 0), d.month - 1, d.day)));
}

/**
 * Splits the total into instalments. Rounding remainders land on the final
 * payment, so the instalments always add up to exactly the total.
 */
export function buildInstallmentSchedule(params: {
  totalAmount: number;
  registrationFee: number;
  installmentCount: number;
  intervalMonths: number;
  /// Which season's calendar the instalments fall on.
  seasonStart: Date;
  now?: Date;
}): ScheduledInstallment[] {
  const { totalAmount, registrationFee, installmentCount, intervalMonths } = params;

  const calendar = clubDueDates(params.seasonStart);

  /**
   * The club collects on four dates. A plan asking for more than four gets
   * the calendar first and then keeps the plan's own interval from the last
   * of them, rather than silently stacking everything on one day.
   */
  const dueFor = (index: number): Date =>
    index < calendar.length
      ? calendar[index]
      : addMonths(calendar[calendar.length - 1], (index - calendar.length + 1) * intervalMonths);

  if (installmentCount <= 1) {
    // Paying in one go is due on the first of the club's dates.
    return [{ sequence: 1, dueDate: calendar[0], amount: round2(totalAmount) }];
  }

  // The registration fee is charged once, up front, and is not spread out.
  const spreadable = round2(totalAmount - registrationFee);

  // Whole shekels: an instalment of 562.50 is not an amount anyone hands
  // over, and the parts still add up to exactly the spreadable total.
  const portions = splitWholeShekels(spreadable, installmentCount);

  return portions.map((portion, i) => ({
    sequence: i + 1,
    dueDate: dueFor(i),
    amount: i === 0 ? round2(portion + registrationFee) : portion,
  }));
}

/// Sums what has actually been paid against a subscription.
export async function getSubscriptionBalance(subscriptionId: string): Promise<{
  total: number;
  paid: number;
  remaining: number;
  nextDueDate: Date | null;
  overdueCount: number;
}> {
  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    include: { installments: { orderBy: { sequence: 'asc' } } },
  });

  if (!subscription) {
    return { total: 0, paid: 0, remaining: 0, nextDueDate: null, overdueCount: 0 };
  }

  const total = toNumber(subscription.totalAmount);
  const paid = subscription.installments.reduce((sum, i) => sum + toNumber(i.paidAmount), 0);
  const now = new Date();

  const unpaid = subscription.installments.filter((i) => i.status !== 'PAID' && i.status !== 'CANCELLED');
  const overdueCount = unpaid.filter((i) => i.dueDate < now).length;

  return {
    total: round2(total),
    paid: round2(paid),
    remaining: round2(Math.max(0, total - paid)),
    nextDueDate: unpaid[0]?.dueDate ?? null,
    overdueCount,
  };
}

/// Derives the status an instalment should carry given what has been paid.
export function deriveInstallmentStatus(amount: number, paidAmount: number, dueDate: Date): InstallmentStatus {
  if (paidAmount >= amount - 0.001) return 'PAID';
  if (paidAmount > 0) return 'PARTIALLY_PAID';
  if (dueDate < new Date()) return 'OVERDUE';
  return 'PENDING';
}

/**
 * Re-derives a subscription's status from what has actually been paid.
 *
 * Money can leave a subscription as well as arrive — a payment gets voided, an
 * amount is corrected downwards, a price is raised — and before this existed
 * only the arriving case updated the status. A voided payment therefore left
 * the subscription reading ACTIVE with nothing paid, which is how a family that
 * owes the full fee could show up as settled.
 *
 * DRAFT and CANCELLED are deliberate administrative states, so they are never
 * overwritten; the rest follow the money.
 */
export async function syncSubscriptionStatus(subscriptionId: string): Promise<SubscriptionStatus | null> {
  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, status: true },
  });
  if (!subscription) return null;
  if (subscription.status === 'CANCELLED' || subscription.status === 'DRAFT') return subscription.status;

  const stillOwing = await prisma.installment.count({
    where: { subscriptionId, status: { notIn: ['PAID', 'CANCELLED'] } },
  });

  const next: SubscriptionStatus = stillOwing === 0 ? 'ACTIVE' : 'AWAITING_PAYMENT';
  if (next === subscription.status) return next;

  await prisma.subscription.update({ where: { id: subscriptionId }, data: { status: next } });
  return next;
}

/**
 * Rebuilds a subscription's paid amounts from scratch, from the payments that
 * are still COMPLETED.
 *
 * This is the safe way to change anything about money after the fact: rather
 * than trying to unwind one payment's effect on the instalments, throw the
 * allocation away and replay what remains, oldest first. Used when a payment is
 * edited, voided, or the price changes underneath.
 */
/**
 * Splits an amount into whole shekels.
 *
 * Nobody hands over 562.50 at a counter, and a schedule reading 458.33,
 * 708.34, 708.33 is one a parent has to squint at to check. The division is
 * still even — the odd shekels are spread one each over the earliest
 * payments rather than dumped on the last, so no single instalment is
 * noticeably out of step with the others.
 *
 * The parts always add back up to exactly what went in; it is the club's
 * money and it is not allowed to drift by a rounding step.
 */
export function splitWholeShekels(total: number, count: number): number[] {
  if (count <= 0) return [];

  const whole = Math.round(total);
  // A total that is not itself whole has nowhere round to go. It keeps its
  // own fraction on the last part rather than quietly changing the price.
  const fraction = round2(total - whole);

  const base = Math.floor(whole / count);
  const spare = whole - base * count;

  return Array.from({ length: count }, (_, i) => {
    const amount = base + (i < spare ? 1 : 0);
    return i === count - 1 ? round2(amount + fraction) : amount;
  });
}

export async function reallocateSubscription(subscriptionId: string): Promise<void> {
  await prisma.installment.updateMany({
    where: { subscriptionId },
    data: { paidAmount: 0, status: 'PENDING', paidAt: null },
  });

  const payments = await prisma.payment.findMany({
    where: { subscriptionId, status: 'COMPLETED' },
    orderBy: { paidAt: 'asc' },
    select: { amount: true },
  });

  for (const payment of payments) {
    await applyPaymentToInstallments(subscriptionId, toNumber(payment.amount));
  }

  // Anything still unpaid and past its date goes back to OVERDUE, which the
  // wipe above cleared.
  await prisma.installment.updateMany({
    where: { subscriptionId, status: 'PENDING', dueDate: { lt: new Date() } },
    data: { status: 'OVERDUE' },
  });

  await syncSubscriptionStatus(subscriptionId);
}

/// The paper receipt books hold six receipts each, and the electronic series
/// follows the same books.
const RECEIPTS_PER_BOOK = 6;

/**
 * The serial as it is printed on a receipt: book/receipt, e.g. "0019/3".
 *
 * The serial is one running count across every book, so it rolls over on its
 * own: 0019/6 is followed by 0020/1. Historical payments predate the series and
 * carry only their hand-written paper numbers, so they get null.
 */
export function formatReceiptSerial(serial: number | null | undefined): string | null {
  if (serial == null) return null;
  const book = Math.floor((serial - 1) / RECEIPTS_PER_BOOK) + 1;
  const receipt = ((serial - 1) % RECEIPTS_PER_BOOK) + 1;
  return `${String(book).padStart(4, '0')}/${receipt}`;
}

/**
 * The next electronic receipt serial.
 *
 * Straight from a Postgres sequence: nextval is atomic, so two admins saving a
 * payment at the same instant cannot be handed the same number. Deriving it
 * from max()+1 in application code could, and a receipt series with a repeat in
 * it is worse than no series at all.
 */
export async function nextReceiptSerial(): Promise<number> {
  const [row] = await prisma.$queryRaw<{ nextval: bigint }[]>`
    SELECT nextval('payment_receipt_serial_seq') AS nextval
  `;
  return Number(row.nextval);
}

/**
 * Applies a payment to a subscription, filling the oldest unpaid instalments
 * first. Returns the instalments that changed so the caller can notify.
 */
export async function applyPaymentToInstallments(
  subscriptionId: string,
  amount: number
): Promise<{ updated: string[]; leftover: number }> {
  const installments = await prisma.installment.findMany({
    where: { subscriptionId, status: { notIn: ['PAID', 'CANCELLED'] } },
    orderBy: { sequence: 'asc' },
  });

  let remaining = round2(amount);
  const updated: string[] = [];

  for (const installment of installments) {
    if (remaining <= 0) break;

    const due = round2(toNumber(installment.amount) - toNumber(installment.paidAmount));
    const applied = Math.min(due, remaining);
    const newPaid = round2(toNumber(installment.paidAmount) + applied);
    const status = deriveInstallmentStatus(toNumber(installment.amount), newPaid, installment.dueDate);

    await prisma.installment.update({
      where: { id: installment.id },
      data: { paidAmount: newPaid, status, paidAt: status === 'PAID' ? new Date() : installment.paidAt },
    });

    updated.push(installment.id);
    remaining = round2(remaining - applied);
  }

  await syncSubscriptionStatus(subscriptionId);

  return { updated, leftover: remaining };
}

/// Flips PENDING instalments whose due date has passed to OVERDUE.
export async function markOverdueInstallments(): Promise<number> {
  const { count } = await prisma.installment.updateMany({
    where: { status: 'PENDING', dueDate: { lt: new Date() } },
    data: { status: 'OVERDUE' },
  });
  return count;
}
