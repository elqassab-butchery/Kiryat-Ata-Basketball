import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../prisma';
import { asyncHandler } from '../../lib/http';
import { serialize } from '../../lib/serialize';
import { normalizePhone } from '../../lib/phone';
import {
  fetchInboundMedia,
  getThread,
  listConversations,
  markThreadRead,
  sendDirect,
  sendReply,
} from '../../services/conversations';

/// Two-way WhatsApp: the inbox, one thread, and replying to it.
export const adminConversationsRouter = Router();

/**
 * GET /api/admin/conversations/unread — the nav badge.
 *
 * Its own endpoint so the badge can be polled without pulling the whole list
 * down on a timer.
 */
adminConversationsRouter.get(
  '/conversations/unread',
  asyncHandler(async (_req, res) => {
    const unread = await prisma.notificationLog.count({
      where: { channel: 'WHATSAPP', direction: 'INBOUND', readAt: null },
    });

    res.json({ unread });
  })
);

/**
 * GET /api/admin/conversations/media/:messageId — an inbound attachment.
 *
 * Declared before the `:phone` route below, which would otherwise swallow
 * "media" as a phone number. The bytes are proxied rather than redirected to
 * because Twilio's media URLs need the account credentials, and handing one to
 * a browser would leak a standing link to a family's photo.
 */
adminConversationsRouter.get(
  '/conversations/media/:messageId',
  asyncHandler(async (req, res) => {
    const { body, contentType } = await fetchInboundMedia(req.params.messageId);

    res.setHeader('Content-Type', contentType);
    // A parent's photo is not something to leave in a shared cache.
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(body);
  })
);

/// GET /api/admin/conversations — the inbox, most recent activity first.
adminConversationsRouter.get(
  '/conversations',
  asyncHandler(async (req, res) => {
    const query = z
      .object({
        page: z.coerce.number().min(1).default(1),
        pageSize: z.coerce.number().min(1).max(100).default(50),
      })
      .parse(req.query);

    res.json(serialize(await listConversations(query)));
  })
);

/// GET /api/admin/conversations/:phone — one thread, oldest message first.
adminConversationsRouter.get(
  '/conversations/:phone',
  asyncHandler(async (req, res) => {
    const phone = normalizePhone(req.params.phone);
    res.json(serialize(await getThread(phone)));
  })
);

/// POST /api/admin/conversations/:phone/read — clears the unread badge.
adminConversationsRouter.post(
  '/conversations/:phone/read',
  asyncHandler(async (req, res) => {
    const phone = normalizePhone(req.params.phone);
    const count = await markThreadRead(phone);

    res.json({ ok: true, marked: count });
  })
);

/**
 * POST /api/admin/conversations/:phone/reply — a typed reply.
 *
 * Fails with `service_window_closed` when more than 24 hours have passed since
 * the parent's last message, because Meta will not carry a free-form message
 * then. The client turns that into the "ask them to write again" action rather
 * than a generic error.
 */
adminConversationsRouter.post(
  '/conversations/:phone/reply',
  asyncHandler(async (req, res) => {
    const phone = normalizePhone(req.params.phone);
    const body = z.object({ message: z.string().min(1).max(1000) }).parse(req.body);

    const result = await sendReply(phone, body.message);

    res.json(serialize(result));
  })
);

/**
 * POST /api/admin/conversations/:phone/direct — a message the club starts.
 *
 * For writing to a family who has not messaged in, and for answering one whose
 * reply window has shut. Goes out inside the approved general-purpose template,
 * the only thing Meta carries in either case. Accepts any number, so this is
 * also how a brand-new conversation begins.
 */
adminConversationsRouter.post(
  '/conversations/:phone/direct',
  asyncHandler(async (req, res) => {
    const phone = normalizePhone(req.params.phone);
    const body = z.object({ message: z.string().min(1).max(1000) }).parse(req.body);

    const result = await sendDirect(phone, body.message);

    res.json(serialize(result));
  })
);
