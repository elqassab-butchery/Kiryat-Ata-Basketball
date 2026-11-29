import { prisma } from '../prisma';
import { ApiError } from '../lib/http';

/*
 * A practice date is a calendar day, not a moment, so it is stored as UTC
 * midnight of that day — the same instant no matter where the server runs.
 *
 * It used to be built with `new Date(y, m - 1, d)`, which is local midnight and
 * therefore a *different* stored value on every machine: 2026-09-06 became
 * 2026-09-05T21:00Z here (UTC+3) and 2026-09-06T00:00Z on Render (UTC). The
 * unique key is (child, slot, date), so the same session marked from both
 * places did not collide — it inserted a second full set of rows, and the
 * history counted a class of five as ten.
 */
export function parseAttendanceDate(value: string): Date {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/// The inverse of parseAttendanceDate. UTC components, to match how the value
/// was built; local ones would shift the day back west of UTC.
function formatDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * How far back attendance stays editable.
 *
 * A session used to be final the moment its day ended, which assumed a coach
 * always marks the register on the day. They do not: a practice gets missed,
 * or counted wrong, and it is noticed a week later when someone looks at the
 * record. Leaving the only correction path as "ask an admin to edit the
 * database" meant the history quietly drifted out of true.
 *
 * A month is long enough to cover that and short enough that the register
 * still settles — nobody is restating last season in March.
 */
export const ATTENDANCE_EDIT_DAYS = 31;

/// The oldest practice date that may still be changed.
export function attendanceEditableFrom(now = new Date()): Date {
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  return new Date(today.getTime() - ATTENDANCE_EDIT_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * The roster for one session (a group, on a given date), with whatever has
 * already been marked. A child with no saved row comes back `present: null`
 * — the caller decides how to default that (the UI defaults it to present).
 */
export async function getAttendanceSession(groupId: string, dateStr: string) {
  const date = parseAttendanceDate(dateStr);

  const group = await prisma.group.findUnique({
    where: { id: groupId },
    include: { practices: { where: { isActive: true }, orderBy: { startTime: 'asc' } } },
  });
  if (!group) throw ApiError.notFound('group_not_found');

  // The slot that normally runs on this weekday. A group can train twice a
  // week, so the day decides which session is being marked.
  const slot = group.practices.find((p) => p.dayOfWeek === date.getUTCDay()) ?? group.practices[0] ?? null;
  if (!slot) throw ApiError.badRequest('group_has_no_practices');

  // `deletedAt: null` as well as `isActive`, and both on purpose: removing a
  // family stamps the children's `deletedAt` but leaves `isActive` alone, so
  // checking only the flag kept a removed child on the roster indefinitely.
  // Renaming a child then reads as the club having gained one — the corrected
  // name on one row, the old one still beside it.
  const enrollments = await prisma.enrollment.findMany({
    where: { groupId, status: { in: ['ACTIVE', 'PENDING'] }, child: { isActive: true, deletedAt: null } },
    include: { child: { select: { id: true, firstName: true, lastName: true, grade: true } } },
  });

  const marks = await prisma.attendance.findMany({
    where: { practiceSlotId: slot.id, date, child: { isActive: true, deletedAt: null } },
    include: { child: { select: { id: true, firstName: true, lastName: true, grade: true } } },
  });
  const byChild = new Map(marks.map((m) => [m.childId, m]));

  /*
   * The roster as it stood that day, not as it stands now.
   *
   * Opening an old session used to list today's whole team: eighteen children
   * who joined a week later appeared on a practice they never attended, each
   * defaulted to "present", so a session the history counted as 3 opened as 23.
   *
   * A session that was taken is exactly its saved marks — saving writes every
   * child on the roster at once, so anyone without a mark was not on the team
   * when it was taken. That is also what the history counts, so the two agree.
   * A session nobody marked lists the children who had joined by the end of
   * that day.
   */
  const children = new Map(marks.map((m) => [m.childId, m.child]));
  if (marks.length === 0) {
    const endOfDay = new Date(date.getTime() + 24 * 60 * 60 * 1000);
    for (const enrollment of enrollments) {
      if (enrollment.joinedAt < endOfDay) children.set(enrollment.child.id, enrollment.child);
    }
    // A day from before the team was entered into the system: nobody "had
    // joined" yet on paper, but the team was there. The current roster is the
    // best list to mark from — an empty one only hides the players.
    if (children.size === 0) {
      for (const enrollment of enrollments) children.set(enrollment.child.id, enrollment.child);
    }
  }

  const roster = [...children.values()]
    .map((child) => ({
      child,
      present: byChild.get(child.id)?.present ?? null,
      note: byChild.get(child.id)?.note ?? '',
    }))
    .sort((a, b) => a.child.firstName.localeCompare(b.child.firstName));

  return {
    group: { id: group.id, nameAr: group.nameAr, nameHe: group.nameHe, color: group.color },
    slot,
    date: dateStr,
    roster,
  };
}

export interface AttendanceHistoryEntry {
  date: string;
  groupId: string;
  nameAr: string;
  nameHe: string;
  color: string;
  present: number;
  absent: number;
  total: number;
}

/// One row per (group, date) that has ever been recorded, most recent first
/// — including today. This is what marks a calendar day as "done" and, for
/// a past day, is the only way left to see who was there.
export async function getAttendanceHistory(groupIds: string[], limit = 200): Promise<AttendanceHistoryEntry[]> {
  if (groupIds.length === 0) return [];

  const records = await prisma.attendance.findMany({
    // The same children the session screen lists: a child removed from the
    // club drops out of both, so the two never disagree on a count.
    where: { practiceSlot: { groupId: { in: groupIds } }, child: { isActive: true, deletedAt: null } },
    include: { practiceSlot: { select: { groupId: true, group: { select: { nameAr: true, nameHe: true, color: true } } } } },
    orderBy: { date: 'desc' },
  });

  const byKey = new Map<string, AttendanceHistoryEntry>();
  for (const record of records) {
    const dateKey = formatDateKey(record.date);
    const key = `${record.practiceSlot.groupId}_${dateKey}`;

    const entry =
      byKey.get(key) ??
      ({
        date: dateKey,
        groupId: record.practiceSlot.groupId,
        nameAr: record.practiceSlot.group.nameAr,
        nameHe: record.practiceSlot.group.nameHe,
        color: record.practiceSlot.group.color,
        present: 0,
        absent: 0,
        total: 0,
      } satisfies AttendanceHistoryEntry);

    if (record.present) entry.present += 1;
    else entry.absent += 1;
    entry.total += 1;
    byKey.set(key, entry);
  }

  return [...byKey.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

export interface AttendanceMarkInput {
  childId: string;
  present: boolean;
  note?: string;
}

/**
 * Upsert rather than insert: correcting a mistake must not create a second row
 * for the same child and session.
 *
 * Anything within ATTENDANCE_EDIT_DAYS of today can still be written, so a
 * session missed or miscounted last week can be put right. Older than that and
 * the register is closed — enforced here rather than only by hiding the button,
 * since the client is not what makes a record trustworthy.
 */
/**
 * Saves one session's marks for one team.
 *
 * The slot and every child must belong to that team. The caller only proves
 * they may mark `groupId`; without these checks a coach could write marks and
 * notes onto another team's session, or onto any child in the club.
 */
export async function saveAttendanceSession(
  groupId: string,
  practiceSlotId: string,
  dateStr: string,
  marks: AttendanceMarkInput[]
) {
  const date = parseAttendanceDate(dateStr);
  if (date < attendanceEditableFrom()) throw ApiError.forbidden('attendance_locked');

  const slot = await prisma.practiceSlot.findFirst({ where: { id: practiceSlotId, groupId }, select: { id: true } });
  if (!slot) throw ApiError.badRequest('slot_not_in_group');

  const onRoster = await prisma.enrollment.findMany({
    where: {
      groupId,
      status: { in: ['ACTIVE', 'PENDING'] },
      childId: { in: marks.map((mark) => mark.childId) },
    },
    select: { childId: true },
  });
  // A child already marked in this session stays markable even if they have
  // since left the team — the screen lists them, so a correction must save.
  const alreadyMarked = await prisma.attendance.findMany({
    where: { practiceSlotId, date, childId: { in: marks.map((mark) => mark.childId) } },
    select: { childId: true },
  });
  const allowed = new Set([...onRoster, ...alreadyMarked].map((e) => e.childId));
  if (marks.some((mark) => !allowed.has(mark.childId))) throw ApiError.badRequest('child_not_in_group');

  await prisma.$transaction(
    marks.map((mark) =>
      prisma.attendance.upsert({
        where: { childId_practiceSlotId_date: { childId: mark.childId, practiceSlotId, date } },
        create: { childId: mark.childId, practiceSlotId, date, present: mark.present, note: mark.note || null },
        update: { present: mark.present, note: mark.note || null },
      })
    )
  );
}

export interface AttendanceSummary {
  from: string;
  to: string;
  items: {
    child: { id: string; firstName: string; lastName: string };
    present: number;
    absent: number;
    total: number;
    rate: number;
  }[];
  overallRate: number;
  sessionsRecorded: number;
}

/**
 * Attendance rate per child over a period — who is drifting away.
 *
 * Lives here rather than in a route because both the admin (any group) and a
 * coach (their own) ask the same question, and the answer must not differ
 * depending on which screen asked it.
 */
export async function getAttendanceSummary(
  groupIds: string[] | null,
  from: Date,
  to: Date
): Promise<AttendanceSummary> {
  const records = await prisma.attendance.findMany({
    where: {
      date: { gte: from, lte: to },
      ...(groupIds ? { practiceSlot: { groupId: { in: groupIds } } } : {}),
    },
    include: {
      child: { select: { id: true, firstName: true, lastName: true } },
      practiceSlot: { select: { groupId: true } },
    },
  });

  const byChild = new Map<
    string,
    { child: { id: string; firstName: string; lastName: string }; present: number; absent: number }
  >();

  for (const record of records) {
    const entry = byChild.get(record.childId) ?? { child: record.child, present: 0, absent: 0 };
    if (record.present) entry.present += 1;
    else entry.absent += 1;
    byChild.set(record.childId, entry);
  }

  const items = [...byChild.values()]
    .map((entry) => {
      const total = entry.present + entry.absent;
      return { ...entry, total, rate: total > 0 ? Math.round((entry.present / total) * 100) : 0 };
    })
    // Worst attendance first — that is the useful order.
    .sort((a, b) => a.rate - b.rate);

  const totalPresent = items.reduce((sum, i) => sum + i.present, 0);
  const totalMarks = items.reduce((sum, i) => sum + i.total, 0);

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    items,
    overallRate: totalMarks > 0 ? Math.round((totalPresent / totalMarks) * 100) : 0,
    sessionsRecorded: new Set(records.map((r) => `${r.practiceSlotId}_${r.date.toISOString()}`)).size,
  };
}
