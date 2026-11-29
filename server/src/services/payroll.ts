import type { PaymentMethod } from '@prisma/client';
import { rawPrisma } from '../prisma';
import { round2, toNumber } from '../lib/serialize';
import { ON_THE_TEAM } from './enrolment';

/*
 * Coach salaries (שכר מאמנים).
 *
 * A coach is paid either a fixed amount a month or by the hour. Hourly pay
 * needs no time sheet: the hours are the coach's teams' weekly practices,
 * counted over the actual days of the month (a month with five Sundays has
 * five Sunday practices). The admin can still override any month's amount —
 * a cancelled practice, a tournament weekend — and the override is what is
 * paid.
 *
 * Club-wide and unscoped on purpose: only the super admin sees salaries.
 */

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function currentMonth(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/// How many times each weekday (0 = Sunday) falls in a yyyy-MM month.
function weekdaysIn(month: string): number[] {
  const [y, m] = month.split('-').map(Number);
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = 1; d <= days; d++) counts[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] += 1;
  return counts;
}

export interface PayrollRow {
  id: string;
  fullName: string;
  phone: string;
  sportIds: string[];
  teams: { id: string; nameHe: string; nameAr: string; color: string; sportId: string; players: number }[];
  weeklyHours: number;
  monthHours: number;
  payType: 'MONTHLY' | 'HOURLY' | null;
  rate: number | null;
  rateNotes: string | null;
  /// What the rate and the schedule come to.
  suggested: number;
  /// What will be (or was) paid: the stored amount when there is one.
  amount: number;
  overridden: boolean;
  status: 'DUE' | 'PAID';
  paidAt: Date | null;
  method: PaymentMethod | null;
  notes: string | null;
}

export async function payrollFor(month: string): Promise<PayrollRow[]> {
  const weekdays = weekdaysIn(month);

  const staff = await rawPrisma.user.findMany({
    where: {
      deletedAt: null,
      OR: [{ role: 'COACH', isActive: true }, { coachPayRate: { isNot: null } }],
    },
    orderBy: { fullName: 'asc' },
    select: {
      id: true,
      fullName: true,
      phone: true,
      sportId: true,
      coachPayRate: true,
      coachPayments: { where: { month } },
      coachedGroups: {
        where: { isActive: true, season: { isActive: true } },
        select: {
          id: true,
          nameHe: true,
          nameAr: true,
          color: true,
          season: { select: { sportId: true } },
          practices: { where: { isActive: true }, select: { dayOfWeek: true, startTime: true, endTime: true } },
          _count: { select: { enrollments: { where: ON_THE_TEAM } } },
        },
      },
    },
  });

  return staff.map((coach) => {
    let weeklyMinutes = 0;
    let monthMinutes = 0;
    for (const group of coach.coachedGroups) {
      for (const slot of group.practices) {
        const length = Math.max(0, minutes(slot.endTime) - minutes(slot.startTime));
        weeklyMinutes += length;
        monthMinutes += length * (weekdays[slot.dayOfWeek] ?? 0);
      }
    }
    const monthHours = round2(monthMinutes / 60);

    const rate = coach.coachPayRate ? toNumber(coach.coachPayRate.rate) : null;
    const payType = coach.coachPayRate?.payType ?? null;
    const suggested = rate === null ? 0 : payType === 'MONTHLY' ? rate : round2(rate * monthHours);

    const record = coach.coachPayments[0];
    const sportIds = [...new Set([...(coach.sportId ? [coach.sportId] : []), ...coach.coachedGroups.map((g) => g.season.sportId)])];

    return {
      id: coach.id,
      fullName: coach.fullName,
      phone: coach.phone,
      sportIds,
      teams: coach.coachedGroups.map((g) => ({
        id: g.id,
        nameHe: g.nameHe,
        nameAr: g.nameAr,
        color: g.color,
        sportId: g.season.sportId,
        players: g._count.enrollments,
      })),
      weeklyHours: round2(weeklyMinutes / 60),
      monthHours: record?.hours != null ? toNumber(record.hours) : monthHours,
      payType,
      rate,
      rateNotes: coach.coachPayRate?.notes ?? null,
      suggested,
      amount: record ? toNumber(record.amount) : suggested,
      overridden: Boolean(record) && toNumber(record!.amount) !== suggested,
      status: record?.status ?? 'DUE',
      paidAt: record?.paidAt ?? null,
      method: record?.method ?? null,
      notes: record?.notes ?? null,
    };
  });
}

export function payrollTotals(rows: PayrollRow[]) {
  const due = rows.reduce((sum, r) => sum + r.amount, 0);
  const paid = rows.filter((r) => r.status === 'PAID').reduce((sum, r) => sum + r.amount, 0);
  return {
    coaches: rows.length,
    missingRate: rows.filter((r) => r.rate === null).length,
    due: round2(due),
    paid: round2(paid),
    remaining: round2(Math.max(0, due - paid)),
  };
}

/// Salaries actually paid, month by month, for the last `count` months up to `month`.
export async function paidByMonth(month: string, count = 12) {
  const [y, m] = month.split('-').map(Number);
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const rows = await rawPrisma.coachPayment.groupBy({
    by: ['month'],
    where: { status: 'PAID', month: { in: months } },
    _sum: { amount: true },
  });
  const byMonth = new Map(rows.map((r) => [r.month, toNumber(r._sum.amount)]));
  return months.map((mm) => ({ month: mm, paid: round2(byMonth.get(mm) ?? 0) }));
}
