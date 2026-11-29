import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { ApiError, asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import {
  getAttendanceHistory,
  getAttendanceSession,
  getAttendanceSummary,
  parseAttendanceDate,
  saveAttendanceSession,
} from '../../services/attendance';

/**
 * Manual attendance, admin side — any group, no ownership check. The same
 * session logic is also exposed to coaches (scoped to their own teams) under
 * /api/coach/attendance.
 */
export const adminAttendanceRouter = Router();

const dateish = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected yyyy-MM-dd');

// ---------------------------------------------------------------------------
// GET /api/admin/attendance/session?groupId=&date=
// ---------------------------------------------------------------------------
adminAttendanceRouter.get(
  '/attendance/session',
  asyncHandler(async (req, res) => {
    const query = z.object({ groupId: z.string(), date: dateish }).parse(req.query);
    res.json(serialize(await getAttendanceSession(query.groupId, query.date)));
  })
);

// ---------------------------------------------------------------------------
// POST /api/admin/attendance/session — save the marks for one session
// ---------------------------------------------------------------------------
adminAttendanceRouter.post(
  '/attendance/session',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        practiceSlotId: z.string(),
        date: dateish,
        marks: z
          .array(z.object({ childId: z.string(), present: z.boolean(), note: z.string().max(300).optional() }))
          .max(200),
      })
      .parse(req.body);

    // The admin may mark any team; the slot says which one this is.
    const slot = await prisma.practiceSlot.findUnique({ where: { id: body.practiceSlotId }, select: { groupId: true } });
    if (!slot) throw ApiError.notFound('slot_not_found');
    await saveAttendanceSession(slot.groupId, body.practiceSlotId, body.date, body.marks);
    res.json({ ok: true, saved: body.marks.length });
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/attendance/history?groupId=&limit= — read-only past sessions
// ---------------------------------------------------------------------------
adminAttendanceRouter.get(
  '/attendance/history',
  asyncHandler(async (req, res) => {
    const query = z.object({ groupId: z.string().optional(), limit: z.coerce.number().min(1).max(500).default(200) }).parse(req.query);

    const groupIds = query.groupId
      ? [query.groupId]
      : (await prisma.group.findMany({ select: { id: true } })).map((g) => g.id);

    res.json(serialize(await getAttendanceHistory(groupIds, query.limit)));
  })
);

// ---------------------------------------------------------------------------
// GET /api/admin/attendance/summary?groupId=&from=&to=
// Attendance rate per child over a period — who is drifting away.
// ---------------------------------------------------------------------------
adminAttendanceRouter.get(
  '/attendance/summary',
  asyncHandler(async (req, res) => {
    const query = z
      .object({ groupId: z.string().optional(), from: dateish.optional(), to: dateish.optional() })
      .parse(req.query);

    // Default to the last 90 days, which covers a term.
    const to = query.to ? parseAttendanceDate(query.to) : new Date();
    const from = query.from ? parseAttendanceDate(query.from) : new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);

    // null means every group — the admin view can ask about the whole club.
    res.json(serialize(await getAttendanceSummary(query.groupId ? [query.groupId] : null, from, to)));
  })
);
