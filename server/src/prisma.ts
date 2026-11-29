import { Prisma, PrismaClient } from '@prisma/client';
import { env } from './env';
import { currentSport } from './lib/sport-context';

const base = new PrismaClient({
  log: env.isProd ? ['warn', 'error'] : ['warn', 'error'],
});

/*
 * Multi-sport scoping.
 *
 * Every table that belongs to a sport hangs off a Season, and every Season has
 * a sportId. When a request runs inside a sport (see lib/sport-context.ts),
 * each read and bulk write on these models is ANDed with "…and it belongs to
 * this sport". A basketball admin therefore cannot list, count, update or
 * delete a handball team, even by id, and no route has to remember to ask.
 */
type Where = Record<string, unknown>;

const SEASON = (s: string): Where => ({ season: { sportId: s } });
const GROUP = (s: string): Where => ({ group: { season: { sportId: s } } });
const SUBSCRIPTION = (s: string): Where => ({ subscription: { season: { sportId: s } } });

/// Models that always belong to exactly one sport.
const OWNED: Record<string, (sportId: string) => Where> = {
  Season: (s) => ({ sportId: s }),
  Group: SEASON,
  PricePlan: SEASON,
  Enrollment: SEASON,
  Subscription: SEASON,
  Consent: SEASON,
  Installment: SUBSCRIPTION,
  Payment: SUBSCRIPTION,
  PracticeSlot: GROUP,
  ScheduleChange: GROUP,
  Event: GROUP,
  Homework: GROUP,
  HomeworkCompletion: (s) => ({ homework: { group: { season: { sportId: s } } } }),
  Announcement: (s) => ({ sportId: s }),
  // Rows with no sport (login codes, a parent writing in, requests from
  // before sports existed) stay visible to every sport's admin.
  RegistrationRequest: (s) => ({ OR: [{ sportId: s }, { sportId: null }] }),
  NotificationLog: (s) => ({ OR: [{ sportId: s }, { sportId: null }] }),
};

/*
 * Families and children are shared — a child may play two sports — so they
 * are only narrowed for staff, and only in lists and counts. A parent always
 * sees their own children; a lookup by id or phone (login, webhooks) is never
 * narrowed.
 */
const STAFF_LISTS: Record<string, (sportId: string) => Where> = {
  User: (s) => ({
    OR: [
      { sportId: s },
      { role: 'ADMIN', sportId: null },
      { children: { some: { enrollments: { some: { season: { sportId: s } } } } } },
    ],
  }),
  Child: (s) => ({
    OR: [{ parent: { sportId: s } }, { enrollments: { some: { season: { sportId: s } } } }],
  }),
};

const LIST_OPS = new Set([
  'findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy', 'updateMany', 'deleteMany',
]);
const UNIQUE_OPS = new Set(['findUnique', 'findUniqueOrThrow', 'update', 'delete']);

/// Models whose rows are stamped with the sport they were created in, and the
/// relation fields that force Prisma's "checked" create input (in which case
/// the sport must be connected rather than set as a scalar).
const STAMPED: Record<string, string[]> = {
  Season: [],
  Announcement: ['group', 'author'],
  RegistrationRequest: ['user', 'reviewedBy'],
  NotificationLog: ['user'],
  User: ['playerChild'],
};

function andWhere(where: Where | undefined, scope: Where): Where {
  if (!where) return scope;
  const existing = where.AND;
  const and = Array.isArray(existing) ? existing : existing ? [existing] : [];
  return { ...where, AND: [...and, scope] };
}

function stamp(model: string, data: Where, sportId: string): Where {
  if ('sportId' in data || 'sport' in data) return data;
  const checked = STAMPED[model]?.some((key) => key in data);
  return checked ? { ...data, sport: { connect: { id: sportId } } } : { ...data, sportId };
}

export const prisma = base.$extends({
  name: 'sport-scope',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const ctx = currentSport();
        const sportId = ctx?.sportId;
        if (!sportId) return query(args);

        const a = (args ?? {}) as Where;
        const owned = OWNED[model];
        const staffScope = ctx.staff ? STAFF_LISTS[model] : undefined;

        if (owned && (LIST_OPS.has(operation) || UNIQUE_OPS.has(operation))) {
          a.where = andWhere(a.where as Where | undefined, owned(sportId));
        } else if (staffScope && ['findMany', 'count', 'groupBy', 'aggregate'].includes(operation)) {
          a.where = andWhere(a.where as Where | undefined, staffScope(sportId));
        }

        if (model in STAMPED) {
          if (operation === 'create' && a.data) a.data = stamp(model, a.data as Where, sportId);
          if (operation === 'createMany' && Array.isArray(a.data)) {
            a.data = (a.data as Where[]).map((row) => stamp(model, row, sportId));
          }
          if (operation === 'upsert' && a.create) a.create = stamp(model, a.create as Where, sportId);
        }

        return query(a as typeof args);
      },
    },
  },
});

export type Db = typeof prisma;
export type Tx = Prisma.TransactionClient;

/// The unscoped client — for seeding and the few lookups that must see every sport.
export const rawPrisma = base;

export async function disconnectPrisma(): Promise<void> {
  await base.$disconnect();
}
