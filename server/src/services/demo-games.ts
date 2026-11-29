import type { RideChoice } from '@prisma/client';
import { rawPrisma } from '../prisma';
import { ON_THE_TEAM } from './enrolment';

/*
 * Demo games (משחקים) and rides (הסעות).
 *
 * Every running team gets a short fixture list — two games already played and
 * four coming up, home and away in turn — and every away game gets a ride: a
 * pickup time and place, and most of the team's families already answered
 * "in the ride" or "we'll drive ourselves", so the ride screens have people in
 * them.
 *
 * Only a team with no games at all is touched, so a real fixture list, an
 * admin's own games and the league sync's games are never mixed with these.
 * Demo games carry no externalId on purpose: the league sync deletes future
 * games with an externalId it no longer sees.
 *
 * Nothing is sent. Games are created un-notified; the admin's "notify" button
 * is still there if a demo calls for it.
 */

/// The opponent, and where their home game is played.
const OPPONENTS: Record<string, [string, string][]> = {
  basketball: [
    ['הפועל קריית ביאליק', 'אולם הספורט קריית ביאליק'],
    ['מכבי קריית ים', 'אולם רוגוזין, קריית ים'],
    ['א.ס. נהריה', 'היכל הספורט נהריה'],
    ['הפועל עכו', 'אולם הספורט העירוני עכו'],
    ['מכבי קריית מוצקין', 'אולם הספורט העירוני, קריית מוצקין'],
    ['מכבי חיפה', 'אולם רוממה, חיפה'],
  ],
};

const RIDE_PICKUP = 'חניון מרכז הספורט, קריית אתא';
const RIDE_NOTES = ['יאסף/תיאסף בדרך — קריית ביאליק', 'יגיע/תגיע ישר מבית הספר', 'הורה מלווה בהסעה'];

/// Days from today, and the kick-off time, of the six games. Two played, four ahead.
const FIXTURES: [number, string][] = [
  [-13, '17:30'],
  [-6, '10:00'],
  [3, '17:30'],
  [8, '10:00'],
  [15, '17:30'],
  [22, '12:00'],
];

function dayFromToday(offset: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset));
}

/// "17:30" minus a number of minutes, as "16:15".
function earlier(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = (h * 60 + m - minutes + 24 * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export async function seedDemoGames(log: (line: string) => void = () => undefined): Promise<{ teams: number; games: number; rides: number }> {
  const groups = await rawPrisma.group.findMany({
    where: { isActive: true, season: { isActive: true }, events: { none: {} } },
    orderBy: [{ season: { sportId: 'asc' } }, { sortOrder: 'asc' }],
    select: {
      id: true,
      nameHe: true,
      season: { select: { sportId: true } },
      practices: { where: { isActive: true }, select: { locationHe: true }, take: 1 },
      enrollments: { where: ON_THE_TEAM, select: { childId: true }, orderBy: { createdAt: 'asc' } },
    },
  });

  let games = 0;
  let rides = 0;

  for (const [teamIndex, group] of groups.entries()) {
    const opponents = OPPONENTS[group.season.sportId] ?? OPPONENTS.basketball;
    const homeVenue = group.practices[0]?.locationHe ?? 'מרכז הספורט, קריית אתא';
    // Teams of one sport do not all play on the same day.
    const shift = teamIndex % 3;

    for (const [gameIndex, [offset, time]] of FIXTURES.entries()) {
      const [opponent, awayVenue] = opponents[(gameIndex + teamIndex) % opponents.length];
      const away = (gameIndex + teamIndex) % 2 === 1;

      const event = await rawPrisma.event.create({
        data: {
          groupId: group.id,
          type: away ? 'AWAY_GAME' : 'HOME_GAME',
          opponentHe: opponent,
          opponentAr: opponent,
          date: dayFromToday(offset + shift),
          time,
          locationHe: away ? awayVenue : homeVenue,
          locationAr: away ? awayVenue : homeVenue,
          rideTime: away ? earlier(time, 75) : null,
          rideLocationHe: away ? RIDE_PICKUP : null,
          rideLocationAr: away ? RIDE_PICKUP : null,
          notesHe: away ? 'יש להגיע עם מדים מלאים ובקבוק מים.' : 'הקהל מוזמן לעודד!',
          notesAr: away ? 'יש להגיע עם מדים מלאים ובקבוק מים.' : 'הקהל מוזמן לעודד!',
          sendWhatsapp: false,
        },
      });
      games += 1;

      if (!away) continue;

      // Most families have answered: about six in ten in the ride, two in ten
      // driving themselves, the rest not yet — so the "who hasn't answered"
      // view has someone in it too.
      const signups = group.enrollments.flatMap(({ childId }, i) => {
        const roll = (i * 7 + gameIndex * 3 + teamIndex) % 10;
        if (roll >= 8) return [];
        const choice: RideChoice = roll < 6 ? 'RIDE' : 'SELF';
        const notes = choice === 'RIDE' && roll === 1 ? RIDE_NOTES[(i + gameIndex) % RIDE_NOTES.length] : null;
        return [{ eventId: event.id, childId, choice, notes }];
      });
      if (signups.length) {
        const created = await rawPrisma.rideSignup.createMany({ data: signups, skipDuplicates: true });
        rides += created.count;
      }
    }

    log(`  games        ${group.nameHe}: ${FIXTURES.length} games`);
  }

  return { teams: groups.length, games, rides };
}

const ONCE_KEY = 'demo.gamesSeededAt';

/**
 * The demo site's games, filled in on the server's first start with
 * DEMO_MODE on — the hosted demo is never seeded by hand after a change like
 * this. Runs once: the setting it leaves behind stops it from refilling a team
 * whose games the admin cleared on purpose.
 */
export async function seedDemoGamesOnce(): Promise<void> {
  const done = await rawPrisma.siteSetting.findUnique({ where: { key: ONCE_KEY } });
  if (done) return;

  const result = { ...(await seedDemoGames()), ...(await seedDemoCoaches()), ...(await seedDemoCamps()) };
  await rawPrisma.siteSetting.upsert({
    where: { key: ONCE_KEY },
    create: { key: ONCE_KEY, value: { at: new Date().toISOString(), ...result } },
    update: { value: { at: new Date().toISOString(), ...result } },
  });
  console.log(`[demo] added: ${result.games} games, ${result.rides} ride answers, ${result.coaches} coaches, ${result.camps} camps (${result.registrations} sign-ups)`);
}

// ---------------------------------------------------------------------------
// Demo coaches with salaries, and demo camps
// ---------------------------------------------------------------------------

const COACH_NAMES = [
  'אבי כהן', 'מירב לוי', 'רון מזרחי', 'שירן פרץ', 'גיל ביטון', 'נועה אזולאי', 'דור אברהם', 'הדס פרידמן',
  'עומר דהן', 'ליאת שפירא', 'יובל חדד', 'טל גבאי', 'אלון סגל', 'קרן וקנין', 'מתן בן דוד', 'אורית רוזן',
  'ניר אוחיון', 'יעלי מלכה', 'עידו קליין', 'מיכל טל',
];

function monthsBack(n: number): string {
  const now = new Date();
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * One demo coach for every two teams of a sport, each with a rate — hourly for
 * most, a fixed monthly wage for some — and the last two months already paid.
 * Only when the club has no coaches at all.
 */
export async function seedDemoCoaches(): Promise<{ coaches: number }> {
  if ((await rawPrisma.user.count({ where: { role: 'COACH' } })) > 0) return { coaches: 0 };

  const groups = await rawPrisma.group.findMany({
    where: { isActive: true, season: { isActive: true } },
    orderBy: [{ season: { sportId: 'asc' } }, { sortOrder: 'asc' }],
    select: { id: true, coachName: true, season: { select: { sportId: true } } },
  });

  const bySport = new Map<string, typeof groups>();
  for (const g of groups) bySport.set(g.season.sportId, [...(bySport.get(g.season.sportId) ?? []), g]);

  let n = 0;
  for (const [sportId, teams] of bySport) {
    for (let i = 0; i < teams.length; i += 2) {
      const pair = teams.slice(i, i + 2);
      const name = COACH_NAMES[n % COACH_NAMES.length];
      n += 1;
      const monthly = n % 4 === 0;
      const coach = await rawPrisma.user.create({
        data: {
          phone: `+97250444${String(n).padStart(4, '0')}`,
          email: `coach${n}@example.com`,
          fullName: name,
          role: 'COACH',
          sportId,
          approval: 'APPROVED',
          approvedAt: new Date(),
          locale: 'he',
          coachedGroups: { connect: pair.map((g) => ({ id: g.id })) },
          coachPayRate: {
            create: monthly
              ? { payType: 'MONTHLY', rate: 2800 + (n % 3) * 400, notes: 'משכורת חודשית קבועה' }
              : { payType: 'HOURLY', rate: 80 + (n % 5) * 10 },
          },
        },
      });
      // The team cards show the coach by name.
      await rawPrisma.group.updateMany({ where: { id: { in: pair.map((g) => g.id) }, coachName: null }, data: { coachName: coach.fullName } });
    }
  }

  // The last two months paid, at what the rates and the schedule come to.
  const { payrollFor } = await import('./payroll');
  for (const month of [monthsBack(2), monthsBack(1)]) {
    const rows = await payrollFor(month);
    for (const r of rows.filter((row) => row.amount > 0)) {
      await rawPrisma.coachPayment.create({
        data: { userId: r.id, month, hours: r.monthHours, amount: r.amount, status: 'PAID', paidAt: new Date(), method: 'BANK_TRANSFER' },
      });
    }
  }
  return { coaches: n };
}

/**
 * A Passover camp, a summer camp and a focused basketball skills week, with a realistic spread of sign-ups (paid, part-paid, waiting).
 * Only when the club has no camps at all.
 */
export async function seedDemoCamps(): Promise<{ camps: number; registrations: number }> {
  if ((await rawPrisma.camp.count()) > 0) return { camps: 0, registrations: 0 };

  const passover = await rawPrisma.camp.create({
    data: {
      kind: 'PASSOVER',
      nameHe: 'מחנה פסח כדורסל 2027',
      descriptionHe: 'שלושה ימים של כדורסל עם המאמנים של המועדון — קליעה, כדרור, משחקי 3 על 3 ותחרות זריקות עונשין. כולל ארוחת בוקר וחולצת מחנה.',
      startDate: new Date(Date.UTC(2027, 3, 25)),
      endDate: new Date(Date.UTC(2027, 3, 27)),
      dailyStart: '08:00',
      dailyEnd: '13:00',
      locationHe: 'מרכז הספורט, קריית אתא',
      price: 450,
      siblingDiscount: 50,
      capacity: 80,
      grades: ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'],
    },
  });
  const summer = await rawPrisma.camp.create({
    data: {
      kind: 'SUMMER',
      nameHe: 'מחנה קיץ עירוני קריית אתא 2027',
      descriptionHe: 'שלושה שבועות של כדורסל, משחקים ובריכה. ימים א׳–ה׳, כולל ארוחת צהריים, הסעה לבריכה בימי שלישי וחולצת מחנה.',
      startDate: new Date(Date.UTC(2027, 6, 4)),
      endDate: new Date(Date.UTC(2027, 6, 22)),
      dailyStart: '08:00',
      dailyEnd: '14:00',
      locationHe: 'מרכז הספורט, קריית אתא',
      price: 1650,
      siblingDiscount: 150,
      capacity: 120,
      grades: [],
    },
  });
  const skills = await rawPrisma.camp.create({
    data: {
      sportId: 'basketball',
      kind: 'SUMMER',
      nameHe: 'שבוע כישורי כדורסל — אימונים מרוכזים',
      descriptionHe: 'שבוע של אימוני כדורסל מקצועיים עם מאמני המחלקה — עבודת רגליים, קליעה והגנה — טורניר סיום ומדליות.',
      startDate: new Date(Date.UTC(2027, 6, 25)),
      endDate: new Date(Date.UTC(2027, 6, 29)),
      dailyStart: '08:30',
      dailyEnd: '12:30',
      locationHe: 'אולם הספורט העירוני, קריית אתא',
      price: 550,
      siblingDiscount: 50,
      capacity: 40,
      grades: ['G3', 'G4', 'G5', 'G6', 'G7', 'G8'],
    },
  });

  const kids = await rawPrisma.child.findMany({
    where: { deletedAt: null, enrollments: { some: { ...ON_THE_TEAM, season: { isActive: true } } } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, grade: true, parentId: true, enrollments: { select: { season: { select: { sportId: true } } } } },
  });

  let registrations = 0;
  const plan: [typeof passover, number][] = [[passover, 3], [summer, 2], [skills, 4]];
  for (const [camp, every] of plan) {
    const perFamily = new Map<string, number>();
    const chosen = kids.filter(
      (k, i) =>
        i % every === 0 &&
        (camp.grades.length === 0 || camp.grades.includes(k.grade)) &&
        (!camp.sportId || k.enrollments.some((e) => e.season.sportId === camp.sportId))
    );
    for (const [i, kid] of chosen.slice(0, camp.capacity - 5).entries()) {
      const nth = perFamily.get(kid.parentId) ?? 0;
      perFamily.set(kid.parentId, nth + 1);
      const price = Number(camp.price) - (nth > 0 ? Number(camp.siblingDiscount) : 0);
      const roll = i % 10;
      const paid = roll < 6 ? price : roll < 8 ? Math.round(price / 2) : 0;
      await rawPrisma.campRegistration.create({
        data: {
          campId: camp.id,
          childId: kid.id,
          price,
          status: roll < 8 ? 'CONFIRMED' : 'PENDING',
          paidAmount: paid,
          paidAt: paid > 0 ? new Date() : null,
          method: paid > 0 ? (roll % 2 ? 'CREDIT_CARD' : 'BANK_TRANSFER') : null,
        },
      });
      registrations += 1;
    }
  }
  return { camps: 3, registrations };
}

// ---------------------------------------------------------------------------
// The demo site's test coach
// ---------------------------------------------------------------------------

export const TEST_COACH_PHONE = '+972504440000'; // 050-444-0000

/**
 * A coach account to try the coach's side with: 050-444-0000, coaching the
 * first two basketball teams, paid by the hour. Kept in place on every start
 * of the demo site — recreated if deleted, never duplicated, and its teams
 * and rate are only filled in when missing (an admin's changes stand).
 */
export async function ensureTestCoach(): Promise<void> {
  const sport = await rawPrisma.sport.findFirst({ where: { id: 'basketball' } }) ?? (await rawPrisma.sport.findFirst({ orderBy: { sortOrder: 'asc' } }));
  if (!sport) return;

  const existing = await rawPrisma.user.findUnique({
    where: { phone: TEST_COACH_PHONE },
    select: { id: true, role: true, coachedGroups: { select: { id: true } }, coachPayRate: { select: { userId: true } } },
  });
  if (existing && existing.role !== 'COACH') return; // the number was given to someone else on purpose

  const teams = await rawPrisma.group.findMany({
    where: { isActive: true, season: { isActive: true, sportId: sport.id } },
    orderBy: { sortOrder: 'asc' },
    take: 2,
    select: { id: true },
  });

  const coach = existing
    ? await rawPrisma.user.update({
        where: { id: existing.id },
        data: { isActive: true, deletedAt: null, approval: 'APPROVED' },
        select: { id: true },
      })
    : await rawPrisma.user.create({
        data: {
          phone: TEST_COACH_PHONE,
          email: 'test.coach@example.com',
          fullName: 'מאמן בדיקה',
          role: 'COACH',
          sportId: sport.id,
          approval: 'APPROVED',
          approvedAt: new Date(),
          locale: 'he',
        },
        select: { id: true },
      });

  if (!existing || existing.coachedGroups.length === 0) {
    await rawPrisma.user.update({ where: { id: coach.id }, data: { coachedGroups: { connect: teams.map((t) => ({ id: t.id })) } } });
  }
  if (!existing?.coachPayRate) {
    await rawPrisma.coachPayRate.upsert({
      where: { userId: coach.id },
      create: { userId: coach.id, payType: 'HOURLY', rate: 90, notes: 'מאמן בדיקה' },
      update: {},
    });
  }
}

export const TEST_PLAYER_PHONE = '+972503330100'; // 050-333-0100

/**
 * A player login on the test coach's own team, so the coach's side and the
 * player's side can be tried together (homework, rides): the demo family's
 * (050-222-0001) child who plays on one of the test coach's teams.
 */
export async function ensureTestPlayer(): Promise<void> {
  if (await rawPrisma.user.findUnique({ where: { phone: TEST_PLAYER_PHONE }, select: { id: true } })) return;

  const coach = await rawPrisma.user.findUnique({ where: { phone: TEST_COACH_PHONE }, select: { coachedGroups: { select: { id: true } } } });
  const teamIds = coach?.coachedGroups.map((g) => g.id) ?? [];
  if (teamIds.length === 0) return;

  const child = await rawPrisma.child.findFirst({
    where: {
      deletedAt: null,
      playerAccount: null,
      parent: { phone: '+972502220001' },
      enrollments: { some: { groupId: { in: teamIds }, ...ON_THE_TEAM } },
    },
    select: { id: true, firstName: true, lastName: true, enrollments: { select: { season: { select: { sportId: true } } }, take: 1 } },
  });
  if (!child) return;

  await rawPrisma.user.create({
    data: {
      phone: TEST_PLAYER_PHONE,
      email: 'test.player@example.com',
      fullName: `${child.firstName} ${child.lastName}`,
      role: 'PLAYER',
      sportId: child.enrollments[0]?.season.sportId ?? null,
      approval: 'APPROVED',
      approvedAt: new Date(),
      locale: 'he',
      playerChildId: child.id,
    },
  });
}

/**
 * A year of paid salaries for the demo site's coaches, so the payroll
 * history has something in it: every coach with a rate, each past month of
 * the last eleven (summer months off — no practices in July and August),
 * paid at what their rate and schedule come to. Only for a coach with no
 * past payments at all, so it never piles onto real ones.
 */
export async function ensureDemoPayrollHistory(): Promise<void> {
  const { payrollFor } = await import('./payroll');
  const now = new Date();
  const months: string[] = [];
  for (let i = 11; i >= 1; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    if (d.getUTCMonth() === 6 || d.getUTCMonth() === 7) continue; // July, August
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  const coaches = await rawPrisma.user.findMany({
    where: { deletedAt: null, coachPayRate: { isNot: null }, coachPayments: { none: { month: { in: months } } } },
    select: { id: true },
  });
  if (coaches.length === 0) return;
  const ids = new Set(coaches.map((c) => c.id));

  for (const [i, month] of months.entries()) {
    const rows = (await payrollFor(month)).filter((r) => ids.has(r.id) && r.amount > 0);
    const [y, m] = month.split('-').map(Number);
    const paidAt = new Date(Date.UTC(y, m, 3)); // paid early the following month
    for (const r of rows) {
      await rawPrisma.coachPayment.create({
        data: { userId: r.id, month, hours: r.monthHours, amount: r.amount, status: 'PAID', paidAt, method: i % 4 === 3 ? 'CHECK' : 'BANK_TRANSFER' },
      });
    }
  }
}

/**
 * Final scores for the demo games already played, so "games played" shows a
 * result. Realistic for each sport, mostly wins. Only demo games (no league
 * id) with no score yet — a real result entered by the club is never touched.
 */
const SCORE_RANGE: Record<string, [number, number]> = {
  basketball: [38, 86],
  handball: [16, 34],
  football: [0, 4],
  karate: [0, 8],
  'roller-hockey': [0, 6],
};

export async function ensureDemoScores(): Promise<{ scored: number }> {
  // Once: after that, results are the club's to enter (or clear) by hand, and a
  // game played since shows as waiting for its result.
  const FLAG = 'demo.scores.v1';
  if (await rawPrisma.siteSetting.findUnique({ where: { key: FLAG }, select: { key: true } })) return { scored: 0 };
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const games = await rawPrisma.event.findMany({
    where: { date: { lt: today }, ourScore: null, externalId: null },
    select: { id: true, group: { select: { season: { select: { sportId: true } } } } },
  });

  let scored = 0;
  for (const game of games) {
    const [lo, hi] = SCORE_RANGE[game.group.season.sportId ?? ''] ?? [0, 5];
    const span = hi - lo + 1;
    // Repeatable per game: the same score on every restart.
    let h = 0;
    for (const ch of game.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const ours = lo + (h % span);
    const margin = Math.max(1, Math.round(span * 0.15));
    // Two in three won, the rest lost or (low-scoring sports) drawn.
    // Draws only where they happen (football, hockey, karate) — never in
    // basketball or handball.
    const drawsPossible = lo < 10;
    const theirs =
      (h >>> 8) % 3 !== 0
        ? Math.max(0, ours - 1 - ((h >>> 4) % margin))
        : ours + (drawsPossible ? 0 : 1) + ((h >>> 12) % (margin + 1));
    await rawPrisma.event.update({ where: { id: game.id }, data: { ourScore: ours, theirScore: theirs } });
    scored++;
  }
  await rawPrisma.siteSetting.create({ data: { key: FLAG, value: { scored, at: new Date().toISOString() } } });
  return { scored };
}
