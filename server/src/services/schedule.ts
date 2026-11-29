import type { Group, PracticeSlot, ScheduleChange, ScheduleChangeType } from '@prisma/client';
import { prisma } from '../prisma';

/**
 * The weekly PracticeSlot rows describe the normal week. ScheduleChange rows
 * describe exceptions. Parents need neither — they need a concrete list of
 * "when is my child next training". This expands one into the other.
 */

export interface PracticeOccurrence {
  /// Stable id: slot + date, or the change id for one-off extra practices.
  id: string;
  groupId: string;
  groupNameAr: string;
  groupNameHe: string;
  groupColor: string;
  date: string; // yyyy-MM-dd
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  locationAr: string;
  locationHe: string;
  status: 'SCHEDULED' | 'CANCELLED' | 'MOVED' | 'EXTRA' | 'LOCATION_CHANGED';
  /// Set when the practice moved, so the UI can show "was: Sunday 17:00".
  originalDate?: string;
  originalStartTime?: string;
  reasonAr?: string | null;
  reasonHe?: string | null;
  coachName?: string | null;
}

function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function startOfDay(date: Date): Date {
  const copy = new Date(date.getTime());
  copy.setHours(0, 0, 0, 0);
  return copy;
}

const STATUS_BY_CHANGE: Record<ScheduleChangeType, PracticeOccurrence['status']> = {
  CANCELLED: 'CANCELLED',
  MOVED: 'MOVED',
  EXTRA: 'EXTRA',
  LOCATION: 'LOCATION_CHANGED',
};

type GroupWithSchedule = Group & {
  practices: PracticeSlot[];
  changes: ScheduleChange[];
  /// The season bounds this group belongs to. A practice slot is a weekly
  /// pattern with no dates of its own, so without these the expansion below
  /// would happily invent sessions for any day it is asked about — including
  /// weeks before the club had a season at all.
  season?: { startDate: Date; endDate: Date } | null;
};

/**
 * Expands `days` worth of practices for the given groups.
 *
 * A MOVED change removes the practice from its original date and re-adds it on
 * the new one, so a parent looking at next week sees it where it actually is.
 */
export function expandSchedule(groups: GroupWithSchedule[], from: Date, days: number): PracticeOccurrence[] {
  const occurrences: PracticeOccurrence[] = [];
  const rangeStart = startOfDay(from);
  const rangeEnd = new Date(rangeStart.getTime() + days * 24 * 60 * 60 * 1000);

  for (const group of groups) {
    /*
     * Clamp to the season.
     *
     * Nothing bounded the expansion until the attendance record started looking
     * a month backwards, at which point it produced a fortnight of August
     * practices that never happened — the season began on the 31st. A weekly
     * pattern is only real between the season's own dates.
     */
    const seasonStart = group.season ? startOfDay(group.season.startDate) : null;
    const seasonEnd = group.season ? startOfDay(group.season.endDate) : null;

    // Index exceptions by the date they affect for O(1) lookup per day.
    const changesByDate = new Map<string, ScheduleChange[]>();
    for (const change of group.changes) {
      const key = toDateKey(change.originalDate);
      const list = changesByDate.get(key) ?? [];
      list.push(change);
      changesByDate.set(key, list);
    }

    // --- regular weekly practices, with exceptions applied ------------------
    for (let cursor = new Date(rangeStart); cursor < rangeEnd; cursor.setDate(cursor.getDate() + 1)) {
      if (seasonStart && cursor < seasonStart) continue;
      if (seasonEnd && cursor > seasonEnd) continue;

      const dateKey = toDateKey(cursor);
      const dayOfWeek = cursor.getDay();

      for (const slot of group.practices) {
        if (!slot.isActive || slot.dayOfWeek !== dayOfWeek) continue;

        const change = changesByDate
          .get(dateKey)
          ?.find((c) => c.type !== 'EXTRA' && (!c.practiceSlotId || c.practiceSlotId === slot.id));

        const base: PracticeOccurrence = {
          id: `${slot.id}_${dateKey}`,
          groupId: group.id,
          groupNameAr: group.nameAr,
          groupNameHe: group.nameHe,
          groupColor: group.color,
          date: dateKey,
          dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
          locationAr: slot.locationAr,
          locationHe: slot.locationHe,
          status: 'SCHEDULED',
          coachName: group.coachName,
        };

        if (!change) {
          occurrences.push(base);
          continue;
        }

        if (change.type === 'CANCELLED') {
          occurrences.push({
            ...base,
            status: 'CANCELLED',
            reasonAr: change.reasonAr,
            reasonHe: change.reasonHe,
          });
          continue;
        }

        if (change.type === 'LOCATION') {
          occurrences.push({
            ...base,
            status: 'LOCATION_CHANGED',
            locationAr: change.newLocationAr ?? base.locationAr,
            locationHe: change.newLocationHe ?? base.locationHe,
            reasonAr: change.reasonAr,
            reasonHe: change.reasonHe,
          });
          continue;
        }

        // MOVED: show a cancelled marker on the old date; the new date is
        // emitted below from the change itself.
        occurrences.push({
          ...base,
          status: 'CANCELLED',
          reasonAr: change.reasonAr,
          reasonHe: change.reasonHe,
        });
      }
    }

    // --- MOVED targets and EXTRA practices ----------------------------------
    for (const change of group.changes) {
      if (change.type !== 'MOVED' && change.type !== 'EXTRA') continue;

      const targetDate = change.newDate ?? change.originalDate;
      if (targetDate < rangeStart || targetDate >= rangeEnd) continue;

      const slot = change.practiceSlotId ? group.practices.find((p) => p.id === change.practiceSlotId) : undefined;

      occurrences.push({
        id: `change_${change.id}`,
        groupId: group.id,
        groupNameAr: group.nameAr,
        groupNameHe: group.nameHe,
        groupColor: group.color,
        date: toDateKey(targetDate),
        dayOfWeek: targetDate.getDay(),
        startTime: change.newStartTime ?? slot?.startTime ?? '00:00',
        endTime: change.newEndTime ?? slot?.endTime ?? '00:00',
        locationAr: change.newLocationAr ?? slot?.locationAr ?? '',
        locationHe: change.newLocationHe ?? slot?.locationHe ?? '',
        status: STATUS_BY_CHANGE[change.type],
        originalDate: change.type === 'MOVED' ? toDateKey(change.originalDate) : undefined,
        originalStartTime: change.type === 'MOVED' ? slot?.startTime : undefined,
        reasonAr: change.reasonAr,
        reasonHe: change.reasonHe,
        coachName: group.coachName,
      });
    }
  }

  return occurrences.sort((a, b) => (a.date === b.date ? a.startTime.localeCompare(b.startTime) : a.date.localeCompare(b.date)));
}

/// Loads the groups a set of children belong to, with their schedule attached.
export async function loadGroupsWithSchedule(groupIds: string[], from: Date, days: number) {
  if (groupIds.length === 0) return [];

  const until = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);

  return prisma.group.findMany({
    where: { id: { in: groupIds } },
    include: {
      practices: { where: { isActive: true }, orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
      season: { select: { startDate: true, endDate: true } },
      changes: {
        where: {
          OR: [
            { originalDate: { gte: startOfDay(from), lt: until } },
            { newDate: { gte: startOfDay(from), lt: until } },
          ],
        },
      },
    },
  });
}

/// Convenience wrapper used by both the parent and admin schedule endpoints.
export async function getUpcomingPractices(groupIds: string[], from: Date, days: number): Promise<PracticeOccurrence[]> {
  const groups = await loadGroupsWithSchedule(groupIds, from, days);
  return expandSchedule(groups as GroupWithSchedule[], from, days);
}

/**
 * The date `back` days before today, at local midnight.
 *
 * Callers that only want what is ahead pass 0 and get today, which is what
 * `new Date()` used to give them directly — but midnight rather than the
 * current moment, so a practice earlier today is not excluded by the clock.
 */
export function startingFrom(back: number): Date {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return new Date(midnight.getTime() - back * 24 * 60 * 60 * 1000);
}
