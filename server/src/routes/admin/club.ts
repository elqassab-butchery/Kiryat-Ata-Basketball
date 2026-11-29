import { Router } from 'express';
import { z } from 'zod';
import type { Prisma, Sport } from '@prisma/client';
import { prisma, rawPrisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { round2, serialize, toNumber } from '../../lib/serialize';
import { withoutSport, withSport } from '../../lib/sport-context';
import { isSuperAdmin } from '../../middleware/auth';
import { ON_THE_TEAM } from '../../services/enrolment';
import { getActiveSeason } from '../../services/season';
import { listSports } from '../../services/sports';
import { campSummary } from '../../services/camps';
import { currentMonth, paidByMonth, payrollFor, payrollTotals } from '../../services/payroll';

/**
 * The whole club on one screen — for the super admin only.
 *
 * Every other admin screen works inside one sport. This one runs each sport's
 * numbers inside that sport's own scope (the same Prisma scoping every sport
 * admin sees, so the per-sport figures here match their dashboards exactly)
 * and then adds them up. People are the exception to "just add them up": a
 * child who plays two sports is two enrolments but one player, so unique
 * counts are taken once, club-wide, with no sport in force.
 */
export const adminClubRouter = Router();

/// The same "on the club's books" rule as the per-sport dashboard (admin/index.ts).
const ON_THE_BOOKS: Prisma.SubscriptionWhereInput = {
  status: { not: 'CANCELLED' },
  child: { deletedAt: null },
};

interface MoneyTotals {
  billed: number;
  collected: number;
  outstanding: number;
  overdueAmount: number;
  overdueInstallments: number;
  collectionRate: number;
}

interface MonthBucket {
  expected: number;
  collected: number;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function moneyTotals(billed: number, collected: number, overdueAmount: number, overdueInstallments: number): MoneyTotals {
  return {
    billed: round2(billed),
    collected: round2(collected),
    outstanding: round2(Math.max(0, billed - collected)),
    overdueAmount: round2(overdueAmount),
    overdueInstallments,
    collectionRate: billed > 0 ? Math.round((collected / billed) * 100) : 0,
  };
}

function monthlyRows(map: Map<string, MonthBucket>) {
  return [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, { expected, collected }]) => ({
      month,
      expected: round2(expected),
      collected: round2(collected),
      missing: round2(Math.max(0, expected - collected)),
    }));
}

/// One sport's picture. Runs inside that sport's scope.
async function sportPicture(sport: Sport, now: Date) {
  const head = { id: sport.id, nameHe: sport.nameHe, nameAr: sport.nameAr, icon: sport.icon, color: sport.color };
  const season = await getActiveSeason();

  const [families, children, coaches, pendingRegistrations] = await Promise.all([
    prisma.user.count({ where: { role: 'PARENT', isActive: true, deletedAt: null } }),
    prisma.child.count({ where: { isActive: true, deletedAt: null } }),
    // The same coaches the drill-down lists: assigned to this sport, or coaching one of its teams.
    withoutSport(() =>
      prisma.user.count({
        where: {
          role: 'COACH',
          isActive: true,
          deletedAt: null,
          OR: [{ sportId: sport.id }, { coachedGroups: { some: { season: { sportId: sport.id } } } }],
        },
      })
    ),
    // Only requests filed under this sport; requests with no sport are counted once, club-wide.
    prisma.registrationRequest.count({ where: { status: 'PENDING', sportId: sport.id } }),
  ]);

  if (!season) {
    return {
      sport: head,
      season: null,
      totals: { teams: 0, capacity: 0, players: 0, families, children, coaches, pendingRegistrations, fillRate: 0 },
      money: moneyTotals(0, 0, 0, 0),
      monthly: [],
      collectedByMethod: [],
      teams: [],
    };
  }

  const [groups, subscriptions, byMethod] = await Promise.all([
    prisma.group.findMany({
      where: { seasonId: season.id, isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: {
        id: true,
        nameHe: true,
        nameAr: true,
        color: true,
        capacity: true,
        coachName: true,
        _count: { select: { enrollments: { where: ON_THE_TEAM } } },
      },
    }),
    prisma.subscription.findMany({
      where: { seasonId: season.id, ...ON_THE_BOOKS },
      select: {
        totalAmount: true,
        enrollment: { select: { groupId: true } },
        installments: { select: { amount: true, paidAmount: true, dueDate: true, status: true } },
      },
    }),
    prisma.payment.groupBy({
      by: ['method'],
      where: { status: 'COMPLETED', subscription: { seasonId: season.id, ...ON_THE_BOOKS } },
      _sum: { amount: true },
    }),
  ]);

  // Every month of the season shows, even a quiet one.
  const monthly = new Map<string, MonthBucket>();
  const cursor = new Date(season.startDate.getFullYear(), season.startDate.getMonth(), 1);
  const seasonEnd = new Date(season.endDate.getFullYear(), season.endDate.getMonth(), 1);
  while (cursor <= seasonEnd) {
    monthly.set(monthKey(cursor), { expected: 0, collected: 0 });
    cursor.setMonth(cursor.getMonth() + 1);
  }

  const perTeam = new Map<string, { billed: number; collected: number; overdueAmount: number; overdueInstallments: number }>();
  let billed = 0;
  let collected = 0;
  let overdueAmount = 0;
  let overdueInstallments = 0;

  for (const sub of subscriptions) {
    const team = perTeam.get(sub.enrollment.groupId) ?? { billed: 0, collected: 0, overdueAmount: 0, overdueInstallments: 0 };
    const total = toNumber(sub.totalAmount);
    billed += total;
    team.billed += total;

    for (const inst of sub.installments) {
      const paid = toNumber(inst.paidAmount);
      collected += paid;
      team.collected += paid;
      if (inst.status === 'CANCELLED') continue;

      const bucket = monthly.get(monthKey(inst.dueDate)) ?? { expected: 0, collected: 0 };
      bucket.expected += toNumber(inst.amount);
      bucket.collected += paid;
      monthly.set(monthKey(inst.dueDate), bucket);

      // Late is unpaid and past its date, whatever the stored status says.
      if (inst.status !== 'PAID' && inst.dueDate < now) {
        const late = Math.max(0, toNumber(inst.amount) - paid);
        overdueAmount += late;
        team.overdueAmount += late;
        overdueInstallments += 1;
        team.overdueInstallments += 1;
      }
    }
    perTeam.set(sub.enrollment.groupId, team);
  }

  const capacity = groups.reduce((sum, g) => sum + g.capacity, 0);
  const players = groups.reduce((sum, g) => sum + g._count.enrollments, 0);

  return {
    sport: head,
    season: { id: season.id, nameHe: season.nameHe, nameAr: season.nameAr, startDate: season.startDate, endDate: season.endDate },
    totals: {
      teams: groups.length,
      capacity,
      players,
      families,
      children,
      coaches,
      pendingRegistrations,
      fillRate: capacity > 0 ? Math.round((players / capacity) * 100) : 0,
    },
    money: moneyTotals(billed, collected, overdueAmount, overdueInstallments),
    monthly: monthlyRows(monthly),
    collectedByMethod: byMethod.map((row) => ({ method: row.method, amount: round2(toNumber(row._sum.amount)) })),
    teams: groups.map((g) => {
      const m = perTeam.get(g.id) ?? { billed: 0, collected: 0, overdueAmount: 0, overdueInstallments: 0 };
      return {
        id: g.id,
        nameHe: g.nameHe,
        nameAr: g.nameAr,
        color: g.color,
        coachName: g.coachName,
        capacity: g.capacity,
        enrolled: g._count.enrollments,
        fillRate: g.capacity > 0 ? Math.round((g._count.enrollments / g.capacity) * 100) : 0,
        billed: round2(m.billed),
        collected: round2(m.collected),
        outstanding: round2(Math.max(0, m.billed - m.collected)),
        overdueAmount: round2(m.overdueAmount),
        overdueInstallments: m.overdueInstallments,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// GET /api/admin/club/overview — every sport, side by side and summed
// ---------------------------------------------------------------------------
adminClubRouter.get(
  '/club/overview',
  asyncHandler(async (req, res) => {
    if (!isSuperAdmin(req.user)) throw ApiError.forbidden('super_admin_only');

    const now = new Date();
    const sports = await listSports();

    // One sport at a time, each in its own scope. Sequential on purpose: a
    // small club, and it keeps the pooled connection count where it was.
    const pictures: Awaited<ReturnType<typeof sportPicture>>[] = [];
    for (const sport of sports) {
      pictures.push(await withSport(sport.id, () => sportPicture(sport, now)));
    }

    // People, counted once each across the whole club.
    const [onTeams, families, coaches, pendingRegistrations, slots] = await withoutSport(() =>
      Promise.all([
        prisma.enrollment.findMany({
          where: { ...ON_THE_TEAM, season: { isActive: true }, group: { isActive: true } },
          select: { childId: true, season: { select: { sportId: true } } },
        }),
        prisma.user.count({ where: { role: 'PARENT', isActive: true, deletedAt: null } }),
        prisma.user.count({ where: { role: 'COACH', isActive: true, deletedAt: null } }),
        prisma.registrationRequest.count({ where: { status: 'PENDING' } }),
        // Every weekly practice of every running team — where the halls come from.
        prisma.practiceSlot.findMany({
          where: { isActive: true, group: { isActive: true, season: { isActive: true } } },
          orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
          select: {
            id: true,
            dayOfWeek: true,
            startTime: true,
            endTime: true,
            locationHe: true,
            group: {
              select: {
                id: true,
                nameHe: true,
                nameAr: true,
                color: true,
                season: { select: { sportId: true } },
                _count: { select: { enrollments: { where: ON_THE_TEAM } } },
              },
            },
          },
        }),
      ])
    );

    /*
     * Halls (אולמות). A hall is not a table of its own yet: it is the place a
     * weekly practice is held, as typed on the practice. Spelling is the only
     * key, so whitespace is tidied and nothing else is guessed at.
     */
    const halls = new Map<string, { name: string; slots: unknown[] }>();
    for (const slot of slots) {
      const name = slot.locationHe.replace(/\s+/g, ' ').trim() || '—';
      const hall = halls.get(name) ?? { name, slots: [] };
      hall.slots.push({
        id: slot.id,
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        sportId: slot.group.season.sportId,
        team: { id: slot.group.id, nameHe: slot.group.nameHe, nameAr: slot.group.nameAr, color: slot.group.color },
        players: slot.group._count.enrollments,
      });
      halls.set(name, hall);
    }

    // Camps that have not ended, and this month's coach salaries.
    const payMonth = currentMonth(now);
    const [camps, payRows, payHistory] = await Promise.all([
      rawPrisma.camp.findMany({
        where: { isActive: true, endDate: { gte: new Date(now.getTime() - 60 * 86_400_000) } },
        orderBy: { startDate: 'asc' },
        include: { registrations: { select: { status: true, price: true, paidAmount: true } } },
      }),
      payrollFor(payMonth),
      paidByMonth(payMonth),
    ]);

    const sportsPerChild = new Map<string, Set<string>>();
    for (const row of onTeams) {
      const set = sportsPerChild.get(row.childId) ?? new Set<string>();
      set.add(row.season.sportId);
      sportsPerChild.set(row.childId, set);
    }
    const multiSportPlayers = [...sportsPerChild.values()].filter((set) => set.size > 1).length;

    // Money and teams add up across sports.
    const sum = (pick: (p: (typeof pictures)[number]) => number) => pictures.reduce((acc, p) => acc + pick(p), 0);
    const billed = sum((p) => p.money.billed);
    const collected = sum((p) => p.money.collected);
    const capacity = sum((p) => p.totals.capacity);
    const enrolments = sum((p) => p.totals.players);

    const monthly = new Map<string, MonthBucket>();
    for (const p of pictures) {
      for (const row of p.monthly) {
        const bucket = monthly.get(row.month) ?? { expected: 0, collected: 0 };
        bucket.expected += row.expected;
        bucket.collected += row.collected;
        monthly.set(row.month, bucket);
      }
    }

    const byMethod = new Map<string, number>();
    for (const p of pictures) {
      for (const row of p.collectedByMethod) byMethod.set(row.method, (byMethod.get(row.method) ?? 0) + row.amount);
    }

    res.json(
      serialize({
        generatedAt: now,
        totals: {
          sports: sports.length,
          teams: sum((p) => p.totals.teams),
          capacity,
          enrolments,
          uniquePlayers: sportsPerChild.size,
          multiSportPlayers,
          families,
          coaches,
          pendingRegistrations,
          fillRate: capacity > 0 ? Math.round((enrolments / capacity) * 100) : 0,
        },
        money: moneyTotals(billed, collected, sum((p) => p.money.overdueAmount), sum((p) => p.money.overdueInstallments)),
        monthly: monthlyRows(monthly),
        collectedByMethod: [...byMethod.entries()]
          .map(([method, amount]) => ({ method, amount: round2(amount) }))
          .sort((a, b) => b.amount - a.amount),
        sports: pictures,
        camps: camps.map(({ registrations, ...camp }) => ({
          id: camp.id,
          sportId: camp.sportId,
          kind: camp.kind,
          nameHe: camp.nameHe,
          startDate: camp.startDate,
          endDate: camp.endDate,
          price: camp.price,
          capacity: camp.capacity,
          registrationOpen: camp.registrationOpen,
          ...campSummary(camp, registrations),
        })),
        payroll: {
          month: payMonth,
          totals: payrollTotals(payRows),
          rows: payRows.map((r) => ({
            id: r.id,
            fullName: r.fullName,
            sportIds: r.sportIds,
            teams: r.teams.length,
            monthHours: r.monthHours,
            payType: r.payType,
            rate: r.rate,
            amount: r.amount,
            status: r.status,
          })),
          history: payHistory,
        },
        halls: [...halls.values()].sort((a, b) => b.slots.length - a.slots.length),
      })
    );
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/club/drill — the rows behind a number on the club screen
//
// kind: players | families | coaches | pending | overdue
// sportId narrows to one sport, teamId to one team (players), owing=1 keeps
// only players with something left to pay. Club-wide, current seasons only,
// with the same "on the team" and "on the books" rules as the totals.
// ---------------------------------------------------------------------------
const drillQuery = z.object({
  kind: z.enum(['players', 'families', 'coaches', 'pending', 'overdue']),
  sportId: z.string().optional(),
  teamId: z.string().optional(),
  owing: z.enum(['1', '0']).optional(),
});

/// Billed, paid, left and late on one subscription's instalments.
function balanceOf(
  sub: { totalAmount: Prisma.Decimal; installments: { amount: Prisma.Decimal; paidAmount: Prisma.Decimal; dueDate: Date; status: string }[] } | null,
  now: Date
) {
  if (!sub) return { billed: 0, paid: 0, balance: 0, overdue: 0 };
  const billed = toNumber(sub.totalAmount);
  let paid = 0;
  let overdue = 0;
  for (const inst of sub.installments) {
    paid += toNumber(inst.paidAmount);
    if (inst.status !== 'PAID' && inst.status !== 'CANCELLED' && inst.dueDate < now) {
      overdue += Math.max(0, toNumber(inst.amount) - toNumber(inst.paidAmount));
    }
  }
  return { billed: round2(billed), paid: round2(paid), balance: round2(Math.max(0, billed - paid)), overdue: round2(overdue) };
}

const SUB_MONEY = {
  select: {
    status: true,
    totalAmount: true,
    installments: { select: { amount: true, paidAmount: true, dueDate: true, status: true } },
  },
} as const;

adminClubRouter.get(
  '/club/drill',
  asyncHandler(async (req, res) => {
    const q = drillQuery.parse(req.query);
    // A sport admin drills too — from their own overview — but only ever into
    // their own sport, whatever the request asks for.
    if (!isSuperAdmin(req.user)) {
      if (!req.user?.sportId) throw ApiError.forbidden('super_admin_only');
      q.sportId = req.user.sportId;
    }
    const now = new Date();
    const inSport = q.sportId ? { sportId: q.sportId } : {};

    const rows = await withoutSport(async () => {
      if (q.kind === 'players') {
        const enrolments = await prisma.enrollment.findMany({
          where: {
            ...ON_THE_TEAM,
            season: { isActive: true, ...inSport },
            group: { isActive: true },
            ...(q.teamId ? { groupId: q.teamId } : {}),
          },
          orderBy: [{ child: { lastName: 'asc' } }, { child: { firstName: 'asc' } }],
          select: {
            id: true,
            status: true,
            child: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                grade: true,
                gender: true,
                birthDate: true,
                parent: { select: { id: true, fullName: true, phone: true } },
              },
            },
            group: { select: { id: true, nameHe: true, nameAr: true, color: true } },
            season: { select: { sportId: true } },
            subscription: SUB_MONEY,
          },
        });

        const list = enrolments.map((e) => {
          const sub = e.subscription && e.subscription.status !== 'CANCELLED' ? e.subscription : null;
          return {
            id: e.id,
            status: e.status,
            child: { id: e.child.id, firstName: e.child.firstName, lastName: e.child.lastName, grade: e.child.grade, gender: e.child.gender, birthDate: e.child.birthDate },
            parent: e.child.parent,
            sportId: e.season.sportId,
            team: e.group,
            hasSubscription: Boolean(sub),
            ...balanceOf(sub, now),
          };
        });
        return q.owing === '1' ? list.filter((r) => r.balance > 0).sort((a, b) => b.balance - a.balance) : list;
      }

      if (q.kind === 'families') {
        const parents = await prisma.user.findMany({
          where: {
            role: 'PARENT',
            isActive: true,
            deletedAt: null,
            ...(q.sportId
              ? { OR: [{ sportId: q.sportId }, { children: { some: { enrollments: { some: { season: { sportId: q.sportId } } } } } }] }
              : {}),
          },
          orderBy: { fullName: 'asc' },
          select: {
            id: true,
            fullName: true,
            phone: true,
            email: true,
            approval: true,
            sportId: true,
            children: {
              where: { deletedAt: null },
              select: {
                id: true,
                firstName: true,
                lastName: true,
                enrollments: {
                  where: { ...ON_THE_TEAM, season: { isActive: true, ...inSport }, group: { isActive: true } },
                  select: {
                    season: { select: { sportId: true } },
                    group: { select: { id: true, nameHe: true, nameAr: true, color: true } },
                    subscription: SUB_MONEY,
                  },
                },
              },
            },
          },
        });

        return parents.map((p) => {
          const totals = { billed: 0, paid: 0, balance: 0, overdue: 0 };
          const sports = new Set<string>();
          const kids = p.children.map((c) => ({
            id: c.id,
            firstName: c.firstName,
            lastName: c.lastName,
            teams: c.enrollments.map((e) => {
              sports.add(e.season.sportId);
              const m = balanceOf(e.subscription && e.subscription.status !== 'CANCELLED' ? e.subscription : null, now);
              totals.billed += m.billed;
              totals.paid += m.paid;
              totals.balance += m.balance;
              totals.overdue += m.overdue;
              return { ...e.group, sportId: e.season.sportId };
            }),
          }));
          return {
            id: p.id,
            fullName: p.fullName,
            phone: p.phone,
            email: p.email,
            approval: p.approval,
            homeSportId: [...sports][0] ?? p.sportId,
            sports: [...sports],
            children: kids,
            billed: round2(totals.billed),
            paid: round2(totals.paid),
            balance: round2(totals.balance),
            overdue: round2(totals.overdue),
          };
        });
      }

      if (q.kind === 'coaches') {
        const coaches = await prisma.user.findMany({
          where: {
            role: 'COACH',
            isActive: true,
            deletedAt: null,
            ...(q.sportId ? { OR: [{ sportId: q.sportId }, { coachedGroups: { some: { season: { sportId: q.sportId } } } }] } : {}),
          },
          orderBy: { fullName: 'asc' },
          select: {
            id: true,
            fullName: true,
            phone: true,
            email: true,
            sportId: true,
            lastLogin: true,
            coachedGroups: {
              where: { isActive: true, season: { isActive: true, ...inSport } },
              select: {
                id: true,
                nameHe: true,
                nameAr: true,
                color: true,
                season: { select: { sportId: true } },
                _count: { select: { enrollments: { where: ON_THE_TEAM } } },
              },
            },
          },
        });
        return coaches.map((c) => ({
          id: c.id,
          fullName: c.fullName,
          phone: c.phone,
          email: c.email,
          sportId: c.sportId,
          lastLogin: c.lastLogin,
          teams: c.coachedGroups.map((g) => ({ id: g.id, nameHe: g.nameHe, nameAr: g.nameAr, color: g.color, sportId: g.season.sportId, players: g._count.enrollments })),
          players: c.coachedGroups.reduce((sum, g) => sum + g._count.enrollments, 0),
        }));
      }

      if (q.kind === 'pending') {
        const requests = await prisma.registrationRequest.findMany({
          where: { status: 'PENDING', ...inSport },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            sportId: true,
            note: true,
            createdAt: true,
            user: { select: { id: true, fullName: true, phone: true, email: true } },
            children: {
              select: { firstName: true, lastName: true, grade: true, preferredGroup: { select: { nameHe: true, nameAr: true } } },
            },
          },
        });
        return requests.map((r) => ({
          ...r,
          daysWaiting: Math.floor((now.getTime() - r.createdAt.getTime()) / 86_400_000),
        }));
      }

      // overdue — every late instalment, oldest first
      const late = await prisma.installment.findMany({
        where: {
          status: { notIn: ['PAID', 'CANCELLED'] },
          dueDate: { lt: now },
          subscription: {
            ...ON_THE_BOOKS,
            season: { isActive: true, ...inSport },
            ...(q.teamId ? { enrollment: { groupId: q.teamId } } : {}),
          },
        },
        orderBy: { dueDate: 'asc' },
        select: {
          id: true,
          sequence: true,
          dueDate: true,
          amount: true,
          paidAmount: true,
          subscription: {
            select: {
              season: { select: { sportId: true } },
              enrollment: { select: { group: { select: { id: true, nameHe: true, nameAr: true, color: true } } } },
              child: { select: { id: true, firstName: true, lastName: true, parent: { select: { id: true, fullName: true, phone: true } } } },
            },
          },
        },
      });
      return late.map((i) => ({
        id: i.id,
        sequence: i.sequence,
        dueDate: i.dueDate,
        amount: round2(toNumber(i.amount)),
        paid: round2(toNumber(i.paidAmount)),
        left: round2(Math.max(0, toNumber(i.amount) - toNumber(i.paidAmount))),
        daysLate: Math.floor((now.getTime() - i.dueDate.getTime()) / 86_400_000),
        sportId: i.subscription.season.sportId,
        team: i.subscription.enrollment.group,
        child: { id: i.subscription.child.id, firstName: i.subscription.child.firstName, lastName: i.subscription.child.lastName },
        parent: i.subscription.child.parent,
      }));
    });

    res.json(serialize({ kind: q.kind, rows }));
  })
);
