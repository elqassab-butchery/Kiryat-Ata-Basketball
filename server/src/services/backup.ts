import ExcelJS from 'exceljs';
// The backup is of the whole installation, every sport — so it reads unscoped.
import { rawPrisma as prisma } from '../prisma';
import { paymentMethodLabel } from './messages';

/**
 * A copy of the club, in one file.
 *
 * Everything the club could not reconstruct from memory if the database went
 * away: who the families are, which team each child is on, what every
 * subscription costs, every instalment and every payment with its receipt
 * number. Enough to answer "what did this family pay" and "who is on this
 * team" from a text editor, which is what matters at three in the morning
 * when nothing else is working.
 *
 * Deliberately left out: login codes, refresh tokens and the message log.
 * Codes are dead within minutes, tokens are credentials nobody should be
 * mailing around, and the message log is the largest table in the database
 * and the least useful one to recover.
 *
 * It is JSON rather than SQL on purpose. A dump only restores into the same
 * Postgres version with the same schema; this opens in anything, and the
 * club is far more likely to need to read one family's history out of it
 * than to restore the whole database.
 */

export interface Backup {
  takenAt: string;
  counts: Record<string, number>;
  seasons: unknown[];
  groups: unknown[];
  parents: unknown[];
  children: unknown[];
  subscriptions: unknown[];
  payments: unknown[];
}

export async function buildBackup(): Promise<Backup> {
  const [seasons, groups, parents, children, subscriptions, payments] = await Promise.all([
    prisma.season.findMany({ orderBy: { startDate: 'asc' } }),

    prisma.group.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        practices: true,
        pricePlan: true,
        coaches: { select: { id: true, fullName: true, phone: true } },
      },
    }),

    // Staff included: a coach's assignment is part of how the club runs.
    prisma.user.findMany({
      where: { role: { in: ['PARENT', 'COACH', 'ADMIN'] } },
      orderBy: { fullName: 'asc' },
      select: {
        id: true, phone: true, secondaryPhone: true, email: true, fullName: true,
        role: true, locale: true, approval: true, deletedAt: true, notes: true, createdAt: true,
      },
    }),

    // Removed children too — a deletion is reversible in the app, and a
    // backup that quietly dropped them would make it permanent.
    prisma.child.findMany({
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      include: {
        enrollments: { select: { id: true, groupId: true, seasonId: true, status: true, joinedAt: true } },
        playerAccount: { select: { phone: true } },
        consents: { select: { type: true, seasonId: true, acceptedAt: true, signedName: true } },
      },
    }),

    prisma.subscription.findMany({
      orderBy: { createdAt: 'asc' },
      include: { installments: { orderBy: { sequence: 'asc' } } },
    }),

    prisma.payment.findMany({
      orderBy: { paidAt: 'asc' },
      include: { recordedBy: { select: { fullName: true } } },
    }),
  ]);

  return {
    takenAt: new Date().toISOString(),
    counts: {
      seasons: seasons.length,
      groups: groups.length,
      parents: parents.length,
      children: children.length,
      subscriptions: subscriptions.length,
      payments: payments.length,
    },
    seasons,
    groups,
    parents,
    children,
    subscriptions,
    payments,
  };
}

/// One row per record, with the columns a person would want to read. Ids are
/// kept because a backup has to be able to put the pieces back together, not
/// only be read.
type Row = Record<string, string | number | null>;

const day = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : null;

const num = (value: unknown): number => Number(value ?? 0);

/// The club reads this sheet, so it says what the club says rather than what
/// the column is called.
const SUBSCRIPTION_STATUS: Record<string, string> = {
  DRAFT: 'טיוטה',
  AWAITING_PAYMENT: 'ממתין לתשלום',
  ACTIVE: 'פעיל',
  COMPLETED: 'הושלם',
  CANCELLED: 'בוטל',
};

const INSTALLMENT_STATUS: Record<string, string> = {
  PENDING: 'ממתין',
  PARTIALLY_PAID: 'שולם חלקית',
  PAID: 'שולם',
  OVERDUE: 'באיחור',
  CANCELLED: 'בוטל',
};

function sheetsFrom(backup: Awaited<ReturnType<typeof buildBackup>>): { name: string; rows: Row[] }[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const any = backup as any;

  const groupName = new Map<string, string>(any.groups.map((g: any) => [g.id, g.nameHe]));
  const parentName = new Map<string, string>(any.parents.map((p: any) => [p.id, p.fullName]));
  const childRow = new Map<string, any>(any.children.map((c: any) => [c.id, c]));
  const subRow = new Map<string, any>(any.subscriptions.map((s: any) => [s.id, s]));

  const childLabel = (id: string) => {
    const c = childRow.get(id);
    return c ? `${c.firstName} ${c.lastName}` : id;
  };

  return [
    {
      name: 'הורים',
      rows: any.parents.map((p: any) => ({
        id: p.id,
        שם: p.fullName,
        טלפון: p.phone,
        'טלפון נוסף': p.secondaryPhone,
        'מייל': p.email,
        תפקיד: p.role,
        סטטוס: p.approval,
        נמחק: p.deletedAt ? 'כן' : '',
        הערות: p.notes,
      })),
    },
    {
      name: 'ילדים',
      rows: any.children.map((c: any) => ({
        id: c.id,
        שם: `${c.firstName} ${c.lastName}`,
        'הורה': parentName.get(c.parentId) ?? c.parentId,
        parentId: c.parentId,
        'תאריך לידה': day(c.birthDate),
        מגדר: c.gender,
        כיתה: c.grade,
        קבוצה: c.enrollments.map((e: any) => groupName.get(e.groupId) ?? e.groupId).join(' | '),
        'טלפון השחקן': c.playerAccount?.phone ?? '',
        'טופס חתום': c.consents?.length ? 'כן' : '',
        נמחק: c.deletedAt ? 'כן' : '',
      })),
    },
    {
      name: 'מנויים',
      rows: any.subscriptions.map((s: any) => {
        const paid = s.installments.reduce((a: number, i: any) => a + num(i.paidAmount), 0);
        return {
          id: s.id,
          ילד: childLabel(s.childId),
          'הורה': parentName.get(childRow.get(s.childId)?.parentId) ?? '',
          סטטוס: SUBSCRIPTION_STATUS[s.status] ?? s.status,
          'סכום בסיס': num(s.baseAmount),
          הנחה: num(s.discountAmount),
          'סה"כ': num(s.totalAmount),
          שולם: paid,
          יתרה: Math.round((num(s.totalAmount) - paid) * 100) / 100,
        };
      }),
    },
    {
      name: 'תשלומים',
      rows: any.subscriptions.flatMap((s: any) =>
        s.installments.map((i: any) => ({
          ילד: childLabel(s.childId),
          תשלום: i.sequence,
          'מועד תשלום': day(i.dueDate),
          סכום: num(i.amount),
          שולם: num(i.paidAmount),
          יתרה: Math.round((num(i.amount) - num(i.paidAmount)) * 100) / 100,
          סטטוס: INSTALLMENT_STATUS[i.status] ?? i.status,
        }))
      ),
    },
    {
      name: 'תקבולים',
      rows: any.payments.map((p: any) => {
        const sub = subRow.get(p.subscriptionId);
        return {
          תאריך: day(p.paidAt),
          ילד: sub ? childLabel(sub.childId) : '',
          'הורה': sub ? (parentName.get(childRow.get(sub.childId)?.parentId) ?? '') : '',
          סכום: num(p.amount),
          'אמצעי תשלום': paymentMethodLabel(p.method),
          קבלה: p.receiptNumber,
          'נרשם על ידי': p.recordedBy?.fullName ?? '',
          הערות: p.notes,
        };
      }),
    },
    {
      name: 'קבוצות',
      rows: any.groups.map((g: any) => ({
        id: g.id,
        שם: g.nameHe,
        קיבולת: g.capacity,
        מאמן: g.coaches.map((c: any) => c.fullName).join(' | ') || g.coachName,
        אימונים: g.practices
          .map((pr: any) => `${pr.dayOfWeek} ${pr.startTime}-${pr.endTime}`)
          .join(' | '),
        פעילה: g.isActive ? 'כן' : '',
      })),
    },
  ];
}

/**
 * The backup as a workbook — one sheet per thing the club has.
 *
 * Excel rather than JSON for two reasons that happen to agree. The club
 * reads it: a treasurer wanting last month's payments should not be handed a
 * structure to parse. And Brevo refuses a .json attachment outright — the
 * nightly email came back "400 Unsupported file format: json" — so the file
 * nobody could read was also the file that never arrived.
 *
 * Ids stay in the sheets. A backup has to be able to put the pieces back
 * together, not only be read over someone's shoulder.
 */
export async function backupFile(): Promise<{
  filename: string;
  content: Buffer;
  contentType: string;
  counts: Record<string, number>;
}> {
  const backup = await buildBackup();
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Ironi Kiryat Ata';
  workbook.created = new Date(backup.takenAt);

  for (const sheet of sheetsFrom(backup)) {
    const ws = workbook.addWorksheet(sheet.name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    const headers = [...new Set(sheet.rows.flatMap((row) => Object.keys(row)))];

    ws.columns = headers.map((header) => ({
      header,
      key: header,
      // Wide enough for a name or a date without opening every column by
      // hand, capped so an id does not push the rest off the screen.
      width: Math.min(Math.max(header.length + 4, 14), 28),
    }));
    ws.getRow(1).font = { bold: true };
    for (const row of sheet.rows) ws.addRow(row);
  }

  return {
    filename: `kiryat-ata-backup-${backup.takenAt.slice(0, 10)}.xlsx`,
    content: Buffer.from(await workbook.xlsx.writeBuffer()),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    counts: backup.counts,
  };
}
