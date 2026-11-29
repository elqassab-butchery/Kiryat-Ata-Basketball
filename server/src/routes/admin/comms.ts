import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { ApiError, asyncHandler, queryBoolean } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { notifyAnnouncement, notifyScheduleChange } from '../../services/notifications';
import { getUpcomingPractices, startingFrom } from '../../services/schedule';
import { sendWhatsApp } from '../../services/whatsapp';
import { sendEmail } from '../../services/email';
import { env } from '../../env';
import { requireOwner } from '../../middleware/auth';
import { deliveryEvents } from '../../services/email-http';
import { backupFile } from '../../services/backup';
import { sendBackupEmail, sendDailyDigest } from '../../services/digest';
import { normalizeMobile } from '../../lib/phone';

/// Practice changes, announcements and the outbound message log.
export const adminCommsRouter = Router();

const dateish = z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));
const timeish = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// ===========================================================================
// Schedule changes — the feature the club will use most
// ===========================================================================

adminCommsRouter.get(
  '/schedule-changes',
  asyncHandler(async (req, res) => {
    const query = z.object({ groupId: z.string().optional(), upcomingOnly: queryBoolean }).parse(
      req.query
    );

    const changes = await prisma.scheduleChange.findMany({
      where: {
        ...(query.groupId ? { groupId: query.groupId } : {}),
        ...(query.upcomingOnly ? { originalDate: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } : {}),
      },
      orderBy: { originalDate: 'desc' },
      take: 100,
      include: {
        group: { select: { id: true, nameAr: true, nameHe: true, color: true } },
        practiceSlot: { select: { id: true, dayOfWeek: true, startTime: true, endTime: true } },
      },
    });

    res.json(serialize(changes));
  })
);

const scheduleChangeInput = z.object({
  groupId: z.string(),
  practiceSlotId: z.string().nullable().optional(),
  type: z.enum(['CANCELLED', 'MOVED', 'EXTRA', 'LOCATION']),
  originalDate: dateish,
  newDate: dateish.nullable().optional(),
  newStartTime: timeish.nullable().optional(),
  newEndTime: timeish.nullable().optional(),
  newLocationAr: z.string().max(120).nullable().optional(),
  newLocationHe: z.string().max(120).nullable().optional(),
  reasonAr: z.string().max(500).nullable().optional(),
  reasonHe: z.string().max(500).nullable().optional(),
  /// Push it to every parent in the group over WhatsApp right away.
  notify: z.boolean().default(true),
});

adminCommsRouter.post(
  '/schedule-changes',
  asyncHandler(async (req, res) => {
    const body = scheduleChangeInput.parse(req.body);

    // A change alters one dated occurrence of one practice. Without a slot it
    // would apply to every practice the group holds that day, which is not what
    // "move Tuesday's session" means.
    if (body.type !== 'EXTRA' && !body.practiceSlotId) {
      throw ApiError.badRequest('practice_required');
    }

    if (body.type === 'MOVED' && !body.newDate && !body.newStartTime) {
      throw ApiError.badRequest('moved_requires_new_date_or_time');
    }
    if (body.type === 'EXTRA' && !body.newDate) {
      throw ApiError.badRequest('extra_requires_new_date');
    }
    if (body.type === 'LOCATION' && !body.newLocationAr && !body.newLocationHe) {
      throw ApiError.badRequest('location_change_requires_location');
    }

    const change = await prisma.scheduleChange.create({
      data: {
        groupId: body.groupId,
        practiceSlotId: body.practiceSlotId ?? null,
        type: body.type,
        originalDate: new Date(body.originalDate),
        newDate: body.newDate ? new Date(body.newDate) : null,
        newStartTime: body.newStartTime ?? null,
        newEndTime: body.newEndTime ?? null,
        newLocationAr: body.newLocationAr ?? null,
        newLocationHe: body.newLocationHe ?? null,
        reasonAr: body.reasonAr ?? null,
        reasonHe: body.reasonHe ?? null,
      },
      include: { group: true },
    });

    let delivery = { queued: 0 };
    if (body.notify) delivery = await notifyScheduleChange(change.id);

    res.status(201).json(serialize({ change, delivery }));
  })
);

adminCommsRouter.patch(
  '/schedule-changes/:id',
  asyncHandler(async (req, res) => {
    const body = scheduleChangeInput.partial().omit({ notify: true }).parse(req.body);

    const change = await prisma.scheduleChange.update({
      where: { id: req.params.id },
      data: {
        ...body,
        originalDate: body.originalDate ? new Date(body.originalDate) : undefined,
        newDate: body.newDate === undefined ? undefined : body.newDate ? new Date(body.newDate) : null,
      },
    });

    res.json(serialize(change));
  })
);

adminCommsRouter.delete(
  '/schedule-changes/:id',
  asyncHandler(async (req, res) => {
    await prisma.scheduleChange.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);

/// Re-sends the WhatsApp for an existing change, e.g. after fixing a typo.
adminCommsRouter.post(
  '/schedule-changes/:id/notify',
  asyncHandler(async (req, res) => {
  // ?force=true re-sends something already sent, for the case where the first
  // attempt genuinely failed. Without it a second press is refused.
    const { force } = z.object({ force: queryBoolean }).parse(req.query);
    const result = await notifyScheduleChange(req.params.id, { force });
    res.json(result);
  })
);

// ===========================================================================
// Practice calendar preview — what parents will see
// ===========================================================================

adminCommsRouter.get(
  '/schedule',
  asyncHandler(async (req, res) => {
// `back` widens the window into the past, for the attendance record: a practice
// that was never marked leaves no attendance row, so the history built from
// those rows cannot show it. Without this a coach who forgot a session had
// nothing to open — the day existed only in the schedule.
    const query = z
      .object({
        groupId: z.string().optional(),
        days: z.coerce.number().min(1).max(120).default(30),
        back: z.coerce.number().min(0).max(120).default(0),
      })
      .parse(req.query);

    const groups = await prisma.group.findMany({
      where: { isActive: true, ...(query.groupId ? { id: query.groupId } : {}) },
      select: { id: true },
    });

    const practices = await getUpcomingPractices(
      groups.map((g) => g.id),
      startingFrom(query.back),
      query.days + query.back
    );

    res.json(serialize(practices));
  })
);

// ===========================================================================
// Announcements
// ===========================================================================

adminCommsRouter.get(
  '/announcements',
  asyncHandler(async (_req, res) => {
    const announcements = await prisma.announcement.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        group: { select: { id: true, nameAr: true, nameHe: true } },
        author: { select: { fullName: true } },
      },
    });
    res.json(serialize(announcements));
  })
);

const announcementInput = z.object({
  titleAr: z.string().trim().min(2).max(150),
  titleHe: z.string().trim().min(2).max(150),
  bodyAr: z.string().trim().min(2).max(4000),
  bodyHe: z.string().trim().min(2).max(4000),
  audience: z.enum(['ALL', 'GROUP']).default('ALL'),
  groupId: z.string().nullable().optional(),
  isPinned: z.boolean().optional(),
  publish: z.boolean().default(true),
  sendWhatsapp: z.boolean().default(false),
});

adminCommsRouter.post(
  '/announcements',
  asyncHandler(async (req, res) => {
    const body = announcementInput.parse(req.body);

    if (body.audience === 'GROUP' && !body.groupId) throw ApiError.badRequest('group_required');

    const announcement = await prisma.announcement.create({
      data: {
        titleAr: body.titleAr,
        titleHe: body.titleHe,
        bodyAr: body.bodyAr,
        bodyHe: body.bodyHe,
        audience: body.audience,
        groupId: body.audience === 'GROUP' ? body.groupId : null,
        isPinned: body.isPinned ?? false,
        publishedAt: body.publish ? new Date() : null,
        sendWhatsapp: body.sendWhatsapp,
        authorId: req.user!.id,
      },
    });

    let delivery = { queued: 0 };
    if (body.sendWhatsapp && body.publish) delivery = await notifyAnnouncement(announcement.id);

    res.status(201).json(serialize({ announcement, delivery }));
  })
);

adminCommsRouter.patch(
  '/announcements/:id',
  asyncHandler(async (req, res) => {
    const body = announcementInput.partial().omit({ publish: true, sendWhatsapp: true }).parse(req.body);
    const publish = z.object({ publish: z.boolean().optional() }).parse(req.body).publish;

    const announcement = await prisma.announcement.update({
      where: { id: req.params.id },
      data: {
        ...body,
        publishedAt: publish === undefined ? undefined : publish ? new Date() : null,
      },
    });

    res.json(serialize(announcement));
  })
);

adminCommsRouter.delete(
  '/announcements/:id',
  asyncHandler(async (req, res) => {
    await prisma.announcement.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  })
);

adminCommsRouter.post(
  '/announcements/:id/notify',
  asyncHandler(async (req, res) => {
  // ?force=true re-sends something already sent, for the case where the first
  // attempt genuinely failed. Without it a second press is refused.
    const { force } = z.object({ force: queryBoolean }).parse(req.query);
    const result = await notifyAnnouncement(req.params.id, { force });
    res.json(result);
  })
);

// ===========================================================================
// Message log & test send
// ===========================================================================

adminCommsRouter.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        template: z.string().optional(),
        status: z.enum(['QUEUED', 'SENT', 'DELIVERED', 'FAILED']).optional(),
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(200).default(50),
      })
      .parse(req.query);

    // Login codes are operational noise and a security liability — the log is
    // for club correspondence (schedule changes, announcements, receipts).
    const where = {
      template: query.template ? query.template : { notIn: ['otp'] },
      ...(query.status ? { status: query.status } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.notificationLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        include: { user: { select: { fullName: true, phone: true } } },
      }),
      prisma.notificationLog.count({ where }),
    ]);

    res.json(serialize({ items, total, page: query.page, pageSize: query.pageSize }));
  })
);

/**
 * POST /api/admin/notifications/test-email — prove email actually works.
 *
 * There was no way to find out. Every email the club "sent" for its first
 * month went to the server log and nowhere else, because SMTP was never
 * configured, and the message log recorded each one as SENT. This says which
 * of the two happened, in the response, so configuring it does not end in
 * waiting for a parent to write in and hoping.
 */
adminCommsRouter.post(
  '/notifications/test-email',
  requireOwner,
  asyncHandler(async (req, res) => {
    const body = z.object({ to: z.string().email().optional() }).parse(req.body ?? {});

    /*
     * To whoever pressed it, and nobody else.
     *
     * It went to the first address in ADMIN_EMAIL, which is the club's own
     * inbox — so testing the plumbing put a test message in front of the
     * whole club and told the person testing nothing about their own
     * mailbox. A test is a question about where you are standing.
     */
    const me = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { email: true } });
    const to = body.to || me?.email;
    if (!to) throw ApiError.badRequest('no_email_on_your_account');

    const result = await sendEmail({
      to,
      subject: 'בדיקה — עירוני קריית אתא',
      text: 'This is a test from the club app. If you are reading it in your inbox, email is working.',
      template: 'test',
    });

    res.json({
      ...result,
      to,
      // Named so a refusal can be read without guessing: the provider
      // verifies a sender, and the commonest failure is sending as an
      // address it has never heard of.
      from: env.MAIL_FROM || env.SMTP_FROM || env.SMTP_USER || null,
      // The whole point of the endpoint: "ok" is true even when nothing was
      // sent, because the fallback path succeeds at discarding the message.
      delivered: result.ok && !result.simulated,
      configured: env.emailEnabled,
    });
  })
);

/**
 * GET /api/admin/backup — the club in one file, right now.
 *
 * The nightly email carries the same thing, but a backup you can only
 * receive is one you cannot take before doing something you are nervous
 * about. This is that button.
 */
adminCommsRouter.get(
  '/backup',
  requireOwner,
  asyncHandler(async (_req, res) => {
    const backup = await backupFile();
    res.setHeader('Content-Type', backup.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${backup.filename}"`);
    // The name is in the header, which a fetch can only read if it is told
    // the header exists — the API is on another origin.
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(backup.content);
  })
);

/**
 * POST /api/admin/digest/test — send today's summary now.
 *
 * So the club can see what lands in their inbox at eleven without waiting
 * until eleven, and so a failing attachment is found on purpose rather than
 * on the first quiet night.
 */
/**
 * GET /api/admin/email/delivery — what became of the last few emails.
 *
 * Our log says "sent", which only ever meant the provider accepted it. When
 * somebody reports that nothing arrived, this is the question worth asking,
 * and it is the provider who knows the answer: delivered, blocked, deferred,
 * bounced — and why.
 */
adminCommsRouter.get(
  '/email/delivery',
  requireOwner,
  asyncHandler(async (_req, res) => {
    const recent = await prisma.notificationLog.findMany({
      where: { channel: 'EMAIL', status: 'SENT', providerRef: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, createdAt: true, template: true, toPhone: true, providerRef: true },
    });

    const checked = await Promise.all(
      recent.map(async (row) => {
        const simulated = row.providerRef === 'simulated';
        const lookup = simulated ? { events: [], error: 'never actually sent' } : await deliveryEvents(row.providerRef!);
        return {
          at: row.createdAt,
          template: row.template,
          to: row.toPhone,
          messageId: row.providerRef,
          events: lookup.events,
          error: lookup.error,
        };
      })
    );

    res.json(serialize({ provider: env.BREVO_API_KEY ? 'brevo' : env.RESEND_API_KEY ? 'resend' : 'none', checked }));
  })
);

/// Sends the monthly backup now, so the owner can see what lands on the
/// first without waiting for it.
adminCommsRouter.post(
  '/backup/send',
  requireOwner,
  asyncHandler(async (_req, res) => {
    const result = await sendBackupEmail();
    res.json({ ...result, to: env.adminEmails });
  })
);

adminCommsRouter.post(
  '/digest/test',
  requireOwner,
  asyncHandler(async (_req, res) => {
    const result = await sendDailyDigest({ force: true });
    res.json({ ...result, configured: env.emailEnabled, to: env.adminEmails });
  })
);

/// Sends a free-text WhatsApp — useful to verify the Twilio setup.
adminCommsRouter.post(
  '/notifications/test',
  asyncHandler(async (req, res) => {
    const body = z.object({ phone: z.string().min(6), message: z.string().min(1).max(1000) }).parse(req.body);

    const result = await sendWhatsApp({
      to: normalizeMobile(body.phone),
      body: body.message,
      template: 'test',
    });

    res.json(result);
  })
);
