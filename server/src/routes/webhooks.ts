import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { env } from '../env';
import { asyncHandler } from '../lib/http';
import { recordDeliveryStatus, recordInboundWhatsApp } from '../services/whatsapp-inbound';

/// Twilio callbacks: inbound WhatsApp messages and delivery receipts.
export const webhooksRouter = Router();

/// Twilio addresses WhatsApp as "whatsapp:+972...". Everything downstream
/// works in plain E.164.
function stripChannel(address: string): string {
  return address.replace(/^whatsapp:/i, '').trim();
}

/**
 * Rejects anything Twilio did not sign.
 *
 * These routes cannot be authenticated the normal way — Twilio has no JWT to
 * present — so the signature is the only thing between them and an attacker
 * writing rows into NotificationLog, or marking real delivery failures as
 * delivered so they never get looked at.
 *
 * The signature covers the exact URL configured in the Twilio console. Behind
 * Render's proxy that is rebuilt from X-Forwarded-* (app.ts sets `trust
 * proxy`); TWILIO_WEBHOOK_BASE_URL overrides it for the cases where the
 * reconstruction does not match what was configured.
 */
function verifyTwilioSignature(req: Request, res: Response, next: NextFunction) {
  // Without credentials the app is in its simulated mode, where these routes
  // exist only so a local tunnel can exercise them.
  if (!env.twilioEnabled) {
    if (!env.isProd) {
      // eslint-disable-next-line no-console
      console.warn('[webhooks] Twilio not configured — accepting an unsigned callback (dev only)');
      return next();
    }
    return res.status(503).json({ error: 'twilio_not_configured' });
  }

  const signature = req.header('X-Twilio-Signature');
  if (!signature) return res.status(403).json({ error: 'missing_signature' });

  const base = env.TWILIO_WEBHOOK_BASE_URL
    ? env.TWILIO_WEBHOOK_BASE_URL.replace(/\/+$/, '')
    : `${req.protocol}://${req.get('host')}`;
  const url = `${base}${req.originalUrl}`;

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { validateRequest } = require('twilio');

  const valid = validateRequest(env.TWILIO_AUTH_TOKEN as string, signature, url, req.body ?? {});

  if (!valid) {
    // eslint-disable-next-line no-console
    console.warn(
      `[webhooks] rejected an unsigned/mismatched Twilio callback for ${url} — ` +
        'if this is a real Twilio request, set TWILIO_WEBHOOK_BASE_URL to the public origin ' +
        'exactly as configured in the Twilio console.'
    );
    return res.status(403).json({ error: 'invalid_signature' });
  }

  return next();
}

const inboundBody = z.object({
  From: z.string().min(1),
  Body: z.string().default(''),
  MessageSid: z.string().min(1),
  /// Twilio numbers attachments from zero. Only the first is kept: a parent
  /// sending a burst of photos is rare, and the thread shows the message.
  NumMedia: z.string().optional(),
  MediaUrl0: z.string().optional(),
  MediaContentType0: z.string().optional(),
});

/**
 * POST /api/webhooks/twilio/inbound — a parent replied.
 *
 * Configured on the Messaging Service as the inbound request URL. Answers 204
 * rather than TwiML: the auto-reply goes out through the API instead so it
 * lands in NotificationLog like every other message the club sends.
 */
webhooksRouter.post(
  '/twilio/inbound',
  verifyTwilioSignature,
  asyncHandler(async (req, res) => {
    const parsed = inboundBody.safeParse(req.body);

    if (!parsed.success) {
      // Never 4xx a malformed callback: Twilio retries, and a retry loop on a
      // shape we do not understand is worse than dropping the message.
      // eslint-disable-next-line no-console
      console.warn('[webhooks] inbound callback missing expected fields', Object.keys(req.body ?? {}));
      return res.status(204).end();
    }

    const result = await recordInboundWhatsApp({
      from: stripChannel(parsed.data.From),
      body: parsed.data.Body,
      messageSid: parsed.data.MessageSid,
      mediaUrl: parsed.data.MediaUrl0 ?? null,
      mediaType: parsed.data.MediaContentType0 ?? null,
    });

    if (result.optOut) {
      // eslint-disable-next-line no-console
      console.warn(
        `[webhooks] possible opt-out request from ${stripChannel(parsed.data.From)} — ` +
          'see the admin message log (template "inbound_optout")'
      );
    }

    return res.status(204).end();
  })
);

const statusBody = z.object({
  MessageSid: z.string().min(1),
  MessageStatus: z.string().min(1),
  ErrorCode: z.string().optional(),
  ErrorMessage: z.string().optional(),
});

/**
 * POST /api/webhooks/twilio/status — delivery receipt.
 *
 * Configured on the Messaging Service as the status callback URL.
 */
webhooksRouter.post(
  '/twilio/status',
  verifyTwilioSignature,
  asyncHandler(async (req, res) => {
    const parsed = statusBody.safeParse(req.body);

    if (!parsed.success) {
      // eslint-disable-next-line no-console
      console.warn('[webhooks] status callback missing expected fields', Object.keys(req.body ?? {}));
      return res.status(204).end();
    }

    await recordDeliveryStatus({
      messageSid: parsed.data.MessageSid,
      status: parsed.data.MessageStatus,
      errorCode: parsed.data.ErrorCode ?? null,
      errorMessage: parsed.data.ErrorMessage ?? null,
    });

    return res.status(204).end();
  })
);
