import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../env';
import { ATTENDANCE_EDIT_DAYS } from '../services/attendance';
import { prisma } from '../prisma';
import { ApiError, asyncHandler } from '../lib/http';
import { maskPhone, normalizeMobile } from '../lib/phone';
import { consumeRefreshToken, issueRefreshToken, revokeRefreshToken, signAccessToken } from '../lib/tokens';
import { admitUser, liveAccountFirst } from '../services/access';
import { requestOtp, verifyOtp } from '../services/otp';
import { Gender, Grade } from '@prisma/client';
import { createRegistration } from '../services/registration';
import { serialize } from '../lib/serialize';
import { isOwnerPhone, isSuperAdmin, requireAuth } from '../middleware/auth';
import { currentSportId, withoutSport } from '../lib/sport-context';
import { allowedSports, sportFor } from '../services/sport-access';
import { listSports } from '../services/sports';
import type { Role } from '@prisma/client';

/**
 * The sport a fresh session should open in.
 *
 * Staff tied to a sport always open in theirs — choosing another one on the
 * login screen does not widen what they may see. Everyone else gets the sport
 * they picked (the X-Sport header), or the one they signed up under.
 */
async function sessionSport(user: { id: string; role: Role; sportId: string | null }): Promise<string | null> {
  const staff = user.role === 'ADMIN' || user.role === 'COACH';
  if (staff && user.sportId) return user.sportId;
  return sportFor(user, currentSportId() ?? user.sportId);
}

export const authRouter = Router();

/**
 * Blunt protection against someone hammering the OTP endpoint from one IP.
 *
 * Generous in development: the whole team, the app and any test run share one
 * address there, so a tight ceiling locks the developer out of their own login
 * for fifteen minutes with a bare "too many requests". Production keeps the
 * strict limit, which is where it actually guards anything.
 */
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // The demo gets room for a presenter switching logins all afternoon.
  max: env.isProd && !env.DEMO_MODE ? 20 : 200,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: { code: 'too_many_requests' } }),
});

/// Hebrew only. Still accepted from older clients that send it.
const localeSchema = z.enum(['he']).catch('he').default('he');

// ---------------------------------------------------------------------------
// POST /api/auth/otp/request — send a login code (email, or WhatsApp)
// ---------------------------------------------------------------------------
authRouter.post(
  '/otp/request',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        phone: z.string().min(6),
        locale: localeSchema,
        /// Only for a phone with no account yet: where to email the code.
        email: z.string().trim().max(200).optional().nullable(),
        /// Which of the account's addresses to send to, when it has several.
        emailChoice: z.array(z.number().int().min(0).max(20)).max(20).optional().nullable(),
      })
      .parse(req.body);
    const phone = normalizeMobile(body.phone);

    // An account belongs to its own sport(s): at another sport's address it
    // gets no code, and the screen sends it to the right one instead.
    const holder = await withoutSport(() =>
      prisma.user.findFirst({
        where: { OR: [{ phone }, { secondaryPhone: phone }] },
        orderBy: liveAccountFirst,
        select: { id: true, role: true, sportId: true },
      })
    );
    const requested = currentSportId();
    if (holder && requested) {
      const allowed = await allowedSports(holder);
      if (allowed && !allowed.includes(requested)) {
        throw new ApiError(409, 'wrong_sport', undefined, { sports: allowed });
      }
    }

    // In email mode a phone with no account is asked for an address
    // (email_required), so this does say whether a number is registered. That
    // is the price of signing up by email; the code itself still decides access.
    const result = await requestOtp(phone, req.ip, body.email, body.emailChoice);

    /*
     * In production a simulated send means the code went nowhere.
     *
     * Both channels fall back to "simulated" when their credentials are absent
     * — WhatsApp prints to the server log, email does the same — and the
     * request still returned 200, so the login screen cheerfully said "code
     * sent" while nothing had been sent. That is indistinguishable from a lost
     * message, and it is why an account with no email address could not log in
     * to the live site at all. Fail loudly instead; in development this is the
     * normal path and the code comes back in `devCode`.
     */
    // A public demo shows the code on screen instead (DEMO_MODE).
    if (env.isProd && !env.DEMO_MODE && result.simulated) {
      throw new ApiError(503, result.channel === 'email' ? 'email_not_configured' : 'whatsapp_not_configured');
    }

    // A provider that accepted the request and then rejected the message is
    // just as undeliverable, and it used to return 200 with nothing sent.
    if (env.isProd && !env.DEMO_MODE && !result.delivered) {
      throw new ApiError(502, result.channel === 'email' ? 'email_send_failed' : 'whatsapp_send_failed');
    }

    res.json({
      phone: maskPhone(phone),
      expiresAt: result.expiresAt.toISOString(),
      /// Present only in dev, so you can log in before Twilio exists.
      devCode: result.devCode,
      simulated: result.simulated,
      /// "email" or "whatsapp" — the UI tells the parent where to look.
      channel: result.channel,
      sentTo: result.sentTo,
    });
  })
);

// ---------------------------------------------------------------------------
// POST /api/auth/otp/verify — exchange a code for tokens
//
// A known phone logs in. An unknown phone must also supply fullName, which
// creates the parent account in the same step.
// ---------------------------------------------------------------------------
authRouter.post(
  '/otp/verify',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        phone: z.string().min(6),
        code: z.string().min(4).max(8),
        fullName: z.string().trim().min(2).max(120).optional(),
        email: z.string().email().optional().or(z.literal('')),
        locale: localeSchema,
        /// Present only on a sign-up. A family joins with its children named;
        /// an admin reviewing a bare account has nothing to review.
        children: z
          .array(
            z.object({
              firstName: z.string().trim().min(1).max(60),
              lastName: z.string().trim().min(1).max(60),
              birthDate: z.string().optional().nullable(),
              gender: z.nativeEnum(Gender),
              grade: z.nativeEnum(Grade),
              /// Optional: the number this child would sign in with.
              playerPhone: z.string().trim().max(20).optional().nullable().or(z.literal('')),
              preferredGroupId: z.string().optional().nullable(),
            })
          )
          .optional(),
        note: z.string().trim().max(500).optional(),
        /// The sign-up's two direct-marketing checkboxes (WhatsApp, email).
        marketingWhatsapp: z.boolean().optional(),
        marketingEmail: z.boolean().optional(),
      })
      .parse(req.body);

    const phone = normalizeMobile(body.phone);

    let user = await prisma.user.findFirst({
      where: { OR: [{ phone }, { secondaryPhone: phone }] },
      orderBy: liveAccountFirst,
    });
    let created = false;

    // A new family's first correct code comes without their details. Check it
    // but keep it usable, so the same code opens the account once the sign-up
    // form comes back.
    const registering = Boolean(body.fullName && body.children && body.children.length > 0);
    const verified = await verifyOtp(phone, body.code, { consume: registering || Boolean(user) });

    if (!user) {
      if (!registering) {
        // The code was right; the sign-up form is what is still missing.
        throw ApiError.badRequest('registration_required');
      }

      // Pending, not admitted. Any number that passed a code used to become a
      // parent of the club right here, with nobody told.
      user = await createRegistration({
        phone,
        fullName: body.fullName!,
        // The address the code was emailed to (proved by the code), else what they typed.
        email: verified.email ?? (body.email || null),
        locale: body.locale,
        children: body.children!,
        note: body.note ?? null,
        marketingWhatsapp: body.marketingWhatsapp,
        marketingEmail: body.marketingEmail,
      });
      created = true;
    }

    await admitUser(user);

    await prisma.user.update({ where: { id: user.id }, data: { lastLogin: new Date() } });

    // The token carries the phone this person logged in with — a second
    // guardian's own number — so taking that number off the family ends their
    // session (see requireAuth).
    const accessToken = signAccessToken({ sub: user.id, role: user.role, phone });
    const refreshToken = await issueRefreshToken(user.id, req.headers['user-agent']);

    res.json({
      accessToken,
      refreshToken,
      created,
      // The client sends a pending account straight to the waiting screen
      // rather than to a personal area that would be empty and baffling.
      approval: user.approval,
      // The sport this session opens in, and whether it may switch. A sport
      // admin who picked another sport on the login screen is sent to theirs.
      sportId: await sessionSport(user),
      isSuperAdmin: isSuperAdmin(user),
      user: serialize({
        id: user.id,
        phone: user.phone,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        locale: user.locale,
        sportId: user.sportId,
      }),
    });
  })
);

// ---------------------------------------------------------------------------
// POST /api/auth/refresh — rotate a refresh token
// ---------------------------------------------------------------------------
authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const body = z.object({ refreshToken: z.string().min(10) }).parse(req.body);

    const user = await consumeRefreshToken(body.refreshToken);
    if (!user) throw ApiError.unauthorized('invalid_refresh_token');

    const accessToken = signAccessToken({ sub: user.id, role: user.role, phone: user.phone });
    const refreshToken = await issueRefreshToken(user.id, req.headers['user-agent']);

    res.json({
      accessToken,
      refreshToken,
      user: serialize({
        id: user.id,
        phone: user.phone,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        locale: user.locale,
      }),
    });
  })
);

// ---------------------------------------------------------------------------
// POST /api/auth/logout
// ---------------------------------------------------------------------------
authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const body = z.object({ refreshToken: z.string().optional() }).parse(req.body ?? {});
    if (body.refreshToken) await revokeRefreshToken(body.refreshToken);
    res.json({ ok: true });
  })
);

// ---------------------------------------------------------------------------
// GET /api/auth/session — who am I
// ---------------------------------------------------------------------------
authRouter.get(
  '/session',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true, phone: true, fullName: true, email: true, role: true, locale: true,
        deletedAt: true, approval: true, sportId: true,
      },
    });

    if (!user) throw ApiError.unauthorized('account_disabled');
    await admitUser(user);
    const { deletedAt: _deletedAt, approval, ...session } = user;

    /*
     * Whether this account has a family of its own.
     *
     * The personal area is about one's own children, so it is offered on that
     * basis rather than on role. A coach has teams, not sons, and showing them
     * an empty "my children" screen only invites the question of whose children
     * are missing. A parent always gets it even with none on file yet, because
     * that screen is where the first child is added.
     */
    const childCount = await prisma.child.count({
      where: { parentId: session.id, deletedAt: null },
    });

    res.json({
      user: serialize(session),
      // What the waiting screen watches. An admin approving a family takes
      // effect on their next session check, without them logging in again.
      approval,
      /*
       * Whether this is the account that runs the installation, as opposed
       * to the club. It hides a few controls that belong to whoever set the
       * system up — a copy of the whole database among them. The server
       * refuses those routes to anyone else regardless; this only keeps
       * buttons off screens where they would do no good.
       */
      isOwner: session.role === 'ADMIN' && isOwnerPhone(req.user!.phone),
      hasFamily: session.role === 'PARENT' || childCount > 0,
      /*
       * Sports (ענפים). `sportId` is the sport this request ran in — already
       * pinned to the account's own for a sport admin or coach. Only the super
       * admin may switch; the client shows a picker for them alone.
       */
      sportId: currentSportId(),
      isSuperAdmin: isSuperAdmin(session),
      // A parent whose children play two sports may move between those two.
      canSwitchSport: isSuperAdmin(session) || ((await allowedSports(session))?.length ?? 0) > 1,
      allowedSports: await allowedSports(session),
      sports: serialize(await listSports()),
      config: {
        otpDevMode: env.OTP_DEV_MODE || env.DEMO_MODE,
        whatsappLive: env.twilioEnabled,
        /// How the club reaches people: "email" (default) or "whatsapp".
        messageChannel: env.MESSAGE_CHANNEL,
        emailLive: env.emailEnabled,
        // How far back the register may still be changed. Served rather than
        // duplicated in the client, so the button and the rule behind it can
        // never disagree.
        attendanceEditDays: ATTENDANCE_EDIT_DAYS,
      },
    });
  })
);
