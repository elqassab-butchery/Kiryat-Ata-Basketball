import { PrismaClient, type Grade, type GroupGender } from '@prisma/client';
import path from 'path';
import dotenv from 'dotenv';
import { seedDemoCamps, seedDemoCoaches, seedDemoGames } from '../src/services/demo-games';

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const prisma = new PrismaClient();

const ADMIN_PHONE_RAW = process.env.ADMIN_PHONE || '0501110000';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || null;
const ADMIN_NAME = process.env.ADMIN_NAME || 'מנהל ראשי — עירוני קריית אתא';
const COUNTRY = (process.env.DEFAULT_COUNTRY_CODE ?? '+972').replace(/\D/g, '');

function toE164(local: string): string {
  const digits = local.replace(/\D/g, '');
  return digits.startsWith('0') ? `+${COUNTRY}${digits.slice(1)}` : `+${digits}`;
}

/// The club runs a September-to-June year.
function seasonDates(): { start: Date; end: Date; label: string } {
  const now = new Date();
  // Before August we are still in the year that started last September.
  const startYear = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    start: new Date(startYear, 8, 1), // 1 September
    end: new Date(startYear + 1, 5, 30), // 30 June
    label: `${startYear}/${startYear + 1}`,
  };
}

interface GroupSeed {
  nameHe: string;
  descriptionHe: string;
  grades: Grade[];
  gender: GroupGender;
  color: string;
  capacity: number;
  /// [dayOfWeek, start, end] — 0 = Sunday.
  practices: [number, string, string][];
}

interface PlanSeed {
  nameHe: string;
  annualAmount: number;
  siblingDiscountAmount: number;
}

interface SportSeed {
  id: string;
  nameHe: string;
  icon: string;
  color: string;
  /// The sport's own admin — demo numbers, outside the app's placeholder range.
  adminPhone: string;
  adminNameHe: string;
  locationHe: string;
  plans: PlanSeed[];
  groups: GroupSeed[];
}

function group(
  nameHe: string,
  grades: Grade[],
  gender: GroupGender,
  color: string,
  practices: [number, string, string][],
  capacity = 24
): GroupSeed {
  return {
    nameHe,
    descriptionHe: `${nameHe} — אימונים פעמיים בשבוע בהדרכת מאמנים מוסמכים.`,
    grades,
    gender,
    color,
    capacity,
    practices,
  };
}

/**
 * The club's one sport: basketball. The data model is per-sport (it came from
 * a multi-sport codebase), so it still gets a Sport row with its own season,
 * prices, teams, weekly practices and professional admin. Everything here is
 * demo data, editable from the admin panel; re-running the seed never
 * overwrites an edit.
 */
const SPORTS: SportSeed[] = [
  {
    id: 'basketball',
    nameHe: 'כדורסל',
    icon: '🏀',
    color: '#E31218',
    adminPhone: '0501110001',
    adminNameHe: 'אלי הבר',
    locationHe: 'אולם הספורט העירוני, קריית אתא',
    plans: [
      { nameHe: 'בית ספר לכדורסל', annualAmount: 2400, siblingDiscountAmount: 300 },
      { nameHe: 'קבוצות ליגה', annualAmount: 3200, siblingDiscountAmount: 300 },
    ],
    groups: [
      group('ניצנים — גן חובה, א, ב', ['GAN_HOVA', 'G1', 'G2'], 'MIXED', '#F59E0B', [[0, '16:00', '17:00'], [2, '16:00', '17:00']]),
      group('קטסל ג-ד בנים', ['G3', 'G4'], 'MALE', '#1D3178', [[0, '17:00', '18:15'], [2, '17:00', '18:15']], 26),
      group('קטסל ג-ד בנות', ['G3', 'G4'], 'FEMALE', '#E31218', [[1, '17:00', '18:15'], [3, '17:00', '18:15']], 26),
      group('ילדים ה-ו', ['G5', 'G6'], 'MALE', '#3B5BC4', [[0, '18:15', '19:45'], [2, '18:15', '19:45']], 28),
      group('ילדות ה-ו', ['G5', 'G6'], 'FEMALE', '#C2185B', [[1, '18:15', '19:45'], [3, '18:15', '19:45']], 24),
      group('נערים ז-ט', ['G7', 'G8', 'G9'], 'MALE', '#0F1A44', [[1, '19:45', '21:15'], [4, '18:00', '19:30']], 30),
      group('נוער י', ['G10'], 'MALE', '#6B7280', [[2, '19:45', '21:15'], [4, '19:30', '21:00']], 20),
    ],
  },
];

/// Site texts are stored in pairs (…He / …Ar). The site is Hebrew only, so the
/// Ar half carries the same Hebrew text and is never shown.
function mirrored(fields: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    out[`${key}He`] = value;
    out[`${key}Ar`] = value;
  }
  return out;
}

const SITE_SETTINGS: Record<string, unknown> = {
  club: mirrored({ name: 'מועדון הכדורסל עירוני קריית אתא', tagline: 'כדורסל לכל הגילאים, מועדון אחד' }),
  contact: {
    phone: ADMIN_PHONE_RAW,
    email: ADMIN_EMAIL ?? '',
    ...mirrored({ address: 'קריית אתא' }),
    whatsapp: ADMIN_PHONE_RAW,
    facebook: '',
    instagram: '',
  },
  hero: mirrored({
    title: 'הצטרפו לעירוני קריית אתא',
    subtitle: 'בית ספר לכדורסל וקבוצות ליגה — מגן חובה ועד הנוער, אימונים שבועיים בהדרכת מאמנים מוסמכים.',
  }),
  about: mirrored({
    body: 'מועדון הכדורסל עירוני קריית אתא מקיים אימונים סדירים לילדים ולנוער בהדרכת מאמנים מוסמכים, בסביבה בטוחה המעודדת משמעת, עבודת צוות ואהבה למשחק.',
  }),
  payment_instructions: mirrored({
    title: 'אמצעי תשלום',
    // Demo details — replace from the admin panel before going live.
    body: [
      'אמצעי תשלום: מזומן | צ׳קים | כרטיס אשראי | העברה בנקאית.',
      '',
      'פרטי העברה בנקאית (דמו):',
      'בנק: —',
      'סניף: —',
      'מספר חשבון: —',
      'על שם: עירוני קריית אתא',
      '',
      'לאחר ביצוע ההעברה יש לשלוח צילום מסך של האישור במייל למועדון.',
    ].join('\n'),
  }),
  terms: mirrored({
    body: [
      '1. הקפדה על מועדי האימונים ואי-איחור.',
      '2. שמירה על רכוש המועדון ומתקני הספורט.',
      '3. הקפדה על רוח ספורטיבית וכבוד למאמנים ולשחקנים.',
      '4. יידוע ההנהלה על כל מצב רפואי של השחקן/ית.',
      '5. דמי המנוי אינם מוחזרים לאחר תחילת העונה אלא באישור ההנהלה.',
      '6. המועדון אינו אחראי לחפצים אישיים.',
    ].join('\n'),
  }),
  registration: mirrored({
    notice: 'ההרשמה פתוחה. מלאו את פרטי הילד/ה ובחרו את הקבוצה המתאימה.',
  }),
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

async function upsertAdmin(phoneRaw: string, fullName: string, sportId: string | null, email: string | null = null) {
  const phone = toE164(phoneRaw);
  return prisma.user.upsert({
    where: { phone },
    create: {
      phone,
      email,
      fullName,
      role: 'ADMIN',
      sportId,
      locale: 'he',
      approval: 'APPROVED',
      approvedAt: new Date(),
    },
    // Approval is forced on the update too: an admin locked out of the club is
    // the one failure this seed must never be able to cause. The name follows
    // the seed, so re-seeding gives every sport admin their name.
    update: { role: 'ADMIN', fullName, sportId, isActive: true, deletedAt: null, approval: 'APPROVED', locale: 'he' },
  });
}

async function seedSport(sport: SportSeed, order: number, authorId: string) {
  await prisma.sport.upsert({
    where: { id: sport.id },
    create: {
      id: sport.id,
      nameHe: sport.nameHe,
      nameAr: sport.nameHe,
      icon: sport.icon,
      color: sport.color,
      sortOrder: order,
    },
    // The colour follows the crest's athletes; everything else is left as edited.
    update: { color: sport.color },
  });

  const admin = await upsertAdmin(sport.adminPhone, sport.adminNameHe, sport.id);
  console.log(`\n  ${sport.icon} ${sport.nameHe}  — ${admin.fullName}  ${sport.adminPhone}`);

  // --- season --------------------------------------------------------------
  const { start, end, label } = seasonDates();
  let season = await prisma.season.findFirst({ where: { sportId: sport.id, nameHe: label } });
  if (!season) {
    await prisma.season.updateMany({ where: { sportId: sport.id, isActive: true }, data: { isActive: false } });
    season = await prisma.season.create({
      data: {
        sportId: sport.id,
        nameAr: label,
        nameHe: label,
        startDate: start,
        endDate: end,
        isActive: true,
        registrationOpen: true,
      },
    });
  }

  // --- price plans ---------------------------------------------------------
  const pricePlans = [];
  for (const plan of sport.plans) {
    let record = await prisma.pricePlan.findFirst({ where: { seasonId: season.id, nameHe: plan.nameHe } });
    if (!record) {
      record = await prisma.pricePlan.create({
        data: {
          seasonId: season.id,
          nameAr: plan.nameHe,
          nameHe: plan.nameHe,
          annualAmount: plan.annualAmount,
          currency: 'ILS',
          allowInstallments: true,
          installmentCount: 4, // every 3 months
          installmentIntervalMonths: 3,
          installmentSurcharge: 0,
          siblingDiscountPercent: 0,
          siblingDiscountAmount: plan.siblingDiscountAmount,
          registrationFee: 0,
        },
      });
    }
    pricePlans.push(record);
    console.log(`     plan   ${plan.nameHe.padEnd(22)} ${plan.annualAmount} ILS`);
  }

  // --- groups + weekly practices -------------------------------------------
  const groups: { row: { id: string }; seed: GroupSeed }[] = [];
  for (const [index, seed] of sport.groups.entries()) {
    const existing = await prisma.group.findFirst({
      where: { seasonId: season.id, nameHe: seed.nameHe, grades: { equals: seed.grades } },
    });

    const row =
      existing ??
      (await prisma.group.create({
        data: {
          seasonId: season.id,
          pricePlanId: pricePlans[0].id,
          nameAr: seed.nameHe,
          nameHe: seed.nameHe,
          descriptionAr: seed.descriptionHe,
          descriptionHe: seed.descriptionHe,
          grades: seed.grades,
          gender: seed.gender,
          capacity: seed.capacity,
          color: seed.color,
          sortOrder: index + 1,
        },
      }));

    // Team colours follow the crest; a demo re-seed brings old ones along.
    if (existing && existing.color !== seed.color) {
      await prisma.group.update({ where: { id: existing.id }, data: { color: seed.color } });
    }

    const practiceCount = await prisma.practiceSlot.count({ where: { groupId: row.id } });
    if (practiceCount === 0) {
      await prisma.practiceSlot.createMany({
        data: seed.practices.map(([dayOfWeek, startTime, endTime]) => ({
          groupId: row.id,
          dayOfWeek,
          startTime,
          endTime,
          locationAr: sport.locationHe,
          locationHe: sport.locationHe,
        })),
      });
    }

    groups.push({ row, seed });
    const schedule = seed.practices.map(([d, s, e]) => `${DAYS[d]} ${s}-${e}`).join(', ');
    console.log(`     group  ${seed.nameHe.padEnd(30)} ${schedule}`);
  }

  // --- a welcome announcement per sport ------------------------------------
  const titleHe = `עונת ה${sport.nameHe} נפתחה`;
  const welcomeBody = `ברוכים הבאים לעונת ה${sport.nameHe} החדשה בעירוני קריית אתא. ההרשמה פתוחה לכל הקבוצות!`;
  const exists = await prisma.announcement.findFirst({ where: { sportId: sport.id, titleHe } });
  if (!exists) {
    await prisma.announcement.create({
      data: {
        sportId: sport.id,
        titleHe,
        titleAr: titleHe,
        bodyHe: welcomeBody,
        bodyAr: welcomeBody,
        audience: 'ALL',
        isPinned: true,
        publishedAt: new Date(),
        authorId,
      },
    });
  }

  return { season, groups, admin };
}

// --- demo people ---------------------------------------------------------------
//
// Per sport: one demo family (a parent with two children on two of the
// sport's teams, the elder with a player login of their own), plus a roster
// of players on every team so the demo has faces in it. Pictures are
// illustrated avatars, generated from the child's name — never photos of
// real children. Everything is keyed by phone number, so re-running the seed
// finds what it made before instead of duplicating it.

const BOYS = ['איתי', 'נועם', 'אורי', 'יונתן', 'עומר', 'דניאל', 'אריאל', 'רועי', 'איתן', 'יואב', 'עידו', 'אלון', 'תומר', 'גיא', 'עמית', 'בן'];
const GIRLS = ['נועה', 'מאיה', 'תמר', 'שירה', 'יעל', 'אביגיל', 'רוני', 'עלמה', 'ליה', 'הילה', 'אגם', 'מיכל', 'שני', 'דנה', 'ענבר', 'אורי'];
const SURNAMES = ['כהן', 'לוי', 'מזרחי', 'פרץ', 'ביטון', 'אברהם', 'פרידמן', 'אזולאי', 'דהן', 'חדד', 'גבאי', 'שפירא', 'רוזן', 'קליין', 'עמר', 'בן דוד', 'אוחיון', 'גולן'];
const PARENT_NAMES_M = ['אבי', 'משה', 'יוסי', 'רון', 'אלי', 'שי', 'עוזי', 'גל'];
const PARENT_NAMES_F = ['מיכל', 'רחל', 'שרון', 'אורית', 'לימור', 'קרן', 'סיגל', 'דורית'];
const PLAYERS_PER_TEAM = 6;

/// Latin spellings of SURNAMES, for the demo email addresses (same order).
const SURNAMES_LATIN = ['cohen', 'levi', 'mizrahi', 'peretz', 'biton', 'avraham', 'friedman', 'azulay', 'dahan', 'hadad', 'gabay', 'shapira', 'rozen', 'klein', 'amar', 'bendavid', 'ohayon', 'golan'];

/**
 * A demo family's email address. example.com is reserved and can never
 * receive mail, and the server treats it as a demo address: messages to it are
 * recorded as sent and never handed to the email provider. To show a real
 * email arriving during a demo, put your own address on one demo family
 * (Admin → People → edit).
 */
function demoEmail(surname: string, tag: string): string {
  const latin = SURNAMES_LATIN[SURNAMES.indexOf(surname)] ?? 'family';
  return `${latin}.${tag}@example.com`;
}

const GRADE_ORDER: Grade[] = ['GAN_HOVA', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10'];

/// A cheerful illustrated portrait, the same every time for the same seed.
function avatarUrl(seed: string, gender: 'MALE' | 'FEMALE'): string {
  const bg = ['b6e3f4', 'c0aede', 'd1d4f9', 'ffd5dc', 'ffdfbf'][seed.length % 5];
  const hair =
    gender === 'FEMALE' ? 'long01,long02,long03,long05,long07,long10,long13' : 'short01,short02,short03,short04,short05,short06';
  return `https://api.dicebear.com/9.x/adventurer/svg?seed=${encodeURIComponent(seed)}&backgroundColor=${bg}&hair=${hair}`;
}

function birthDateFor(grade: Grade, n: number): Date {
  const { start } = seasonDates();
  // A first-grader turns 7 during the school year that starts in September.
  const age = 6 + GRADE_ORDER.indexOf(grade);
  return new Date(Date.UTC(start.getUTCFullYear() - age, (n * 5) % 12, 1 + ((n * 7) % 27)));
}

async function upsertParent(phoneRaw: string, fullName: string, sportId: string, email: string) {
  const phone = toE164(phoneRaw);
  const user = await prisma.user.upsert({
    where: { phone },
    create: { phone, email, fullName, role: 'PARENT', sportId, locale: 'he', approval: 'APPROVED', approvedAt: new Date() },
    update: { isActive: true, deletedAt: null, approval: 'APPROVED' },
  });
  // An address someone already set (a presenter's own, say) is kept.
  return user.email ? user : prisma.user.update({ where: { id: user.id }, data: { email } });
}

/// One child on one team, created once; their enrolment is made active.
async function upsertChild(
  parentId: string,
  first: string,
  last: string,
  gender: 'MALE' | 'FEMALE',
  grade: Grade,
  n: number,
  groupId: string,
  seasonId: string
) {
  let child = await prisma.child.findFirst({ where: { parentId, firstName: first, lastName: last } });
  if (!child) {
    child = await prisma.child.create({
      data: {
        parentId,
        firstName: first,
        lastName: last,
        gender,
        grade,
        birthDate: birthDateFor(grade, n),
        photoUrl: avatarUrl(`${first}-${last}-${n}`, gender),
      },
    });
  }
  await prisma.enrollment.upsert({
    where: { childId_groupId_seasonId: { childId: child.id, groupId, seasonId } },
    create: { childId: child.id, groupId, seasonId, status: 'ACTIVE' },
    update: {},
  });
  return child;
}

const HOMEWORK: Record<string, { title: string; description: string; linkUrl?: string }[]> = {
  basketball: [
    { title: '50 זריקות עונשין', description: 'זורקים 50 זריקות עונשין ורושמים כמה נכנסו. מביאים את המספר לאימון הבא.' },
    { title: 'כדרור ביד החלשה', description: '10 דקות ביום של כדרור ביד החלשה בלבד — במקום, בהליכה ובריצה קלה.' },
  ],
};

async function seedPeople(
  sport: SportSeed,
  order: number,
  season: { id: string },
  groups: { row: { id: string }; seed: GroupSeed }[],
  adminId: string
) {
  // --- the demo family ----------------------------------------------------------
  const familyPhone = `050222000${order}`;
  const surname = SURNAMES[order];
  const parent = await upsertParent(familyPhone, `${PARENT_NAMES_F[order]} ${surname}`, sport.id, demoEmail(surname, `family${order}`));

  const teamA = groups[1] ?? groups[0];
  const teamB = groups[3] ?? groups[groups.length - 1];
  const genderOf = (g: GroupSeed): 'MALE' | 'FEMALE' => (g.gender === 'FEMALE' ? 'FEMALE' : 'MALE');
  // A girls' team gets a girl's name — chosen up front, so a re-run finds the
  // same child instead of creating another one.
  const elderName = genderOf(teamB.seed) === 'FEMALE' ? GIRLS[order + 2] : BOYS[order + 2];
  const elder = await upsertChild(
    parent.id, elderName, surname, genderOf(teamB.seed), teamB.seed.grades[0], 900 + order, teamB.row.id, season.id
  );
  await upsertChild(
    parent.id, genderOf(teamA.seed) === 'FEMALE' ? GIRLS[order + 5] : BOYS[order + 7], surname,
    genderOf(teamA.seed), teamA.seed.grades[0], 950 + order, teamA.row.id, season.id
  );

  // The elder child's own login (role PLAYER).
  const playerPhone = toE164(`050333000${order}`);
  const elderNow = await prisma.child.findUniqueOrThrow({ where: { id: elder.id } });
  await prisma.user.upsert({
    where: { phone: playerPhone },
    create: {
      phone: playerPhone,
      email: demoEmail(surname, `player${order}`),
      fullName: `${elderNow.firstName} ${elderNow.lastName}`,
      role: 'PLAYER',
      sportId: sport.id,
      locale: 'he',
      approval: 'APPROVED',
      approvedAt: new Date(),
      playerChildId: elder.id,
    },
    update: { isActive: true, deletedAt: null, approval: 'APPROVED' },
  });
  console.log(`     family ${parent.fullName.padEnd(22)} ${familyPhone}  (player login 050333000${order})`);

  // --- a roster on every team -------------------------------------------------------
  let made = 0;
  for (const [gi, { row, seed }] of groups.entries()) {
    for (let k = 0; k < PLAYERS_PER_TEAM; k++) {
      const n = order * 100 + gi * 10 + k;
      const gender: 'MALE' | 'FEMALE' = seed.gender === 'MIXED' ? (k % 2 ? 'FEMALE' : 'MALE') : seed.gender;
      const first = (gender === 'FEMALE' ? GIRLS : BOYS)[(n * 7) % 16];
      const last = SURNAMES[(n * 5 + 3) % SURNAMES.length];
      const grade = seed.grades[k % seed.grades.length];
      // 054 + sport + team + two digits + 000 — ten digits, one family per child.
      const phone = `054${order}${gi}${String(k).padStart(2, '0')}000`;
      const parentName = `${(k % 2 ? PARENT_NAMES_M : PARENT_NAMES_F)[(n * 3) % 8]} ${last}`;
      const family = await upsertParent(phone, parentName, sport.id, demoEmail(last, phone.slice(3, 7)));
      await upsertChild(family.id, first, last, gender, grade, n, row.id, season.id);
      made++;
    }
  }
  console.log(`     players ${made} across ${groups.length} teams (with pictures)`);

  // --- homework ---------------------------------------------------------------------
  const items = HOMEWORK[sport.id] ?? [];
  for (const { row } of groups) {
    for (const [hi, item] of items.entries()) {
      const exists = await prisma.homework.findFirst({ where: { groupId: row.id, title: item.title } });
      if (exists) continue;
      const due = new Date();
      due.setUTCDate(due.getUTCDate() + 4 + hi * 7);
      const homework = await prisma.homework.create({
        data: { groupId: row.id, title: item.title, description: item.description, dueDate: due, createdById: adminId },
      });
      // A few players already did the first one, so the admin view has ticks in it.
      if (hi === 0) {
        const roster = await prisma.enrollment.findMany({ where: { groupId: row.id }, select: { childId: true }, take: 3 });
        await prisma.homeworkCompletion.createMany({
          data: roster.map((e) => ({ homeworkId: homework.id, childId: e.childId })),
          skipDuplicates: true,
        });
      }
    }
  }
}

// --- demo billing ----------------------------------------------------------------
//
// Every seeded player gets a subscription and a realistic payment history, so
// the finance screens, the overview, the parent's payments page and the
// receipts all have something to show. Built with the app's own services, so
// prices, sibling discounts and the instalment calendar are exactly what an
// admin would get by hand. Idempotent: a child who already has a
// subscription is left alone, payments and all.

const METHODS = ['CASH', 'CREDIT_CARD', 'BANK_TRANSFER', 'CHECK'] as const;

async function seedBilling(seasonId: string, adminId: string, sportOrder: number) {
  // The services read the server's env.ts, which refuses OTP dev mode against
  // a hosted database. The seed sends no codes, so switch it off for itself.
  process.env.OTP_DEV_MODE = 'false';
  const { createSubscriptionForChild } = await import('../src/services/subscriptions');
  const billing = await import('../src/services/billing');

  const enrollments = await prisma.enrollment.findMany({
    where: { seasonId, status: 'ACTIVE', subscription: null },
    orderBy: { createdAt: 'asc' },
    select: { childId: true, groupId: true },
  });

  const createdIds: string[] = [];
  for (const [i, e] of enrollments.entries()) {
    const { subscription } = await createSubscriptionForChild({
      childId: e.childId,
      groupId: e.groupId,
      seasonId,
      plan: i % 4 === 0 ? 'FULL' : 'INSTALLMENTS',
    });
    createdIds.push(subscription.id);
  }

  const subscriptions = await prisma.subscription.findMany({
    // Only the ones made just now: a family left unpaid on purpose stays unpaid
    // when the seed runs again.
    where: { id: { in: createdIds } },
    orderBy: { createdAt: 'asc' },
    include: { installments: { orderBy: { sequence: 'asc' } } },
  });

  const now = new Date();
  let paid = 0;
  for (const [i, sub] of subscriptions.entries()) {
    const total = Number(sub.totalAmount);
    const dueSoFar = sub.installments
      .filter((inst) => inst.dueDate <= now)
      .reduce((sum, inst) => sum + Number(inst.amount), 0);

    // A believable mix: most families up to date, some ahead, a few behind.
    const pattern = (i + sportOrder) % 6;
    const amount =
      pattern === 0 ? total // paid the whole year
        : pattern === 5 ? 0 // has not paid — overdue
          : pattern === 4 ? Math.round(dueSoFar / 2) // paid part of what is due
            : dueSoFar; // up to date
    if (amount <= 0) continue;

    // Paid a few days after the season opened, or recently.
    const paidAt = new Date(sub.installments[0]?.dueDate ?? now);
    paidAt.setUTCDate(paidAt.getUTCDate() + 2 + (i % 9));
    if (paidAt > now) paidAt.setTime(now.getTime() - (i % 5 + 1) * 86_400_000);

    const receiptSerial = await billing.nextReceiptSerial();
    await prisma.payment.create({
      data: {
        subscriptionId: sub.id,
        amount,
        currency: sub.currency,
        method: METHODS[i % METHODS.length],
        status: 'COMPLETED',
        paidAt,
        receiptSerial,
        receiptNumber: billing.formatReceiptSerial(receiptSerial),
        recordedById: adminId,
      },
    });
    await billing.applyPaymentToInstallments(sub.id, amount);
    paid++;
  }

  await billing.markOverdueInstallments();
  console.log(`     billing ${createdIds.length} subscriptions, ${paid} payments`);
}

async function main() {
  console.log('Seeding Ironi Kiryat Ata (demo)...\n');

  // --- the club's main admin: every permission (payroll, site texts, staff) --
  const superAdmin = await upsertAdmin(ADMIN_PHONE_RAW, ADMIN_NAME, null, ADMIN_EMAIL);
  console.log(`  main admin   ${superAdmin.fullName}  ${ADMIN_PHONE_RAW}`);
  // The club's named admins — the same list the server ensures on start.
  const { CLUB_ADMINS } = await import('../src/services/club-admins');
  for (const admin of CLUB_ADMINS) {
    await upsertAdmin(admin.phone, admin.fullName, null);
    console.log(`  admin        ${admin.fullName}  ${admin.phone}`);
  }

  for (const [index, sport] of SPORTS.entries()) {
    const seeded = await seedSport(sport, index + 1, superAdmin.id);
    await seedPeople(sport, index + 1, seeded.season, seeded.groups, seeded.admin.id);
    await seedBilling(seeded.season.id, seeded.admin.id, index + 1);
  }

  // --- games and rides (teams with no games yet) ---------------------------
  const demo = await seedDemoGames((line) => console.log(line));
  console.log(`  games        ${demo.games} games for ${demo.teams} teams, ${demo.rides} ride answers`);
  const coaches = await seedDemoCoaches();
  const camps = await seedDemoCamps();
  console.log(`  coaches      ${coaches.coaches} demo coaches with salaries`);
  console.log(`  camps        ${camps.camps} camps, ${camps.registrations} sign-ups`);

  // --- site settings (club-wide) -------------------------------------------
  for (const [key, value] of Object.entries(SITE_SETTINGS)) {
    await prisma.siteSetting.upsert({
      where: { key },
      create: { key, value: value as object },
      update: {}, // never clobber content the admin has already edited
    });
  }
  console.log(`\n  settings     ${Object.keys(SITE_SETTINGS).length} keys`);

  console.log('\nDone. Log in with any admin phone above — the code prints in the server console (or on screen with DEMO_MODE).\n');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
