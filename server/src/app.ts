import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { env } from './env';
import { errorHandler, notFoundHandler } from './middleware/error';
import { authRouter } from './routes/auth';
import { catalogRouter } from './routes/catalog';
import { meRouter } from './routes/me';
import { childrenRouter } from './routes/children';
import { coachRouter } from './routes/coach';
import { playersRouter } from './routes/players';
import { eventsRouter } from './routes/events';
import { subscriptionsRouter } from './routes/subscriptions';
import { paymentsRouter } from './routes/payments';
import { formsRouter } from './routes/forms';
import { adminRouter } from './routes/admin';
import { playerRouter } from './routes/player';
import { webhooksRouter } from './routes/webhooks';
import { campsRouter } from './routes/camps';
import { homeworkRouter } from './routes/homework';
import { fitnessRouter } from './routes/fitness';
import { denyPlayers, requireApproved, requireAuth } from './middleware/auth';
import { sportContextMiddleware } from './services/sports';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Same-origin requests and tools like curl send no Origin header.
        if (!origin) return callback(null, true);

        const normalised = origin.replace(/\/+$/, '');
        if (env.corsOrigins.includes(normalised)) return callback(null, true);

        // In development, accept any localhost port. Vite picks the next free
        // port when another project already holds 5173, so pinning a single
        // port here means the app silently fails to log in.
        if (!env.isProd && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(normalised)) {
          return callback(null, true);
        }

        // Returning false (rather than throwing) omits the CORS headers and
        // lets the browser report a plain CORS error. Throwing here surfaced
        // as an opaque 500, which made a misconfigured origin hard to spot.
        // eslint-disable-next-line no-console
        console.warn(`[cors] rejected origin ${origin} — allowed: ${env.corsOrigins.join(', ') || '(none)'}`);
        callback(null, false);
      },
      credentials: true,
    })
  );

  // The payment webhook needs the raw body for signature checks, so it opts out
  // of the JSON parser by being mounted with its own raw parser first.
  app.use((req, res, next) => {
    if (req.originalUrl === '/api/payments/webhook') return next();
    express.json({ limit: '1mb' })(req, res, next);
  });

  // Form bodies only where Twilio posts them; nothing else takes form data.
  app.use('/api/webhooks', express.urlencoded({ extended: false }));
  app.use(cookieParser());

  if (!env.isProd) app.use(morgan('dev'));

  app.get('/api/health', (_req, res) => {
    // Public, so production says only that it is up. The integration details
    // below are for a developer's own machine.
    if (env.isProd) {
      res.json({ ok: true, time: new Date().toISOString() });
      return;
    }
    res.json({
      ok: true,
      env: env.NODE_ENV,
      whatsapp: env.twilioEnabled ? 'twilio' : 'simulated',
      // "simulated" means codes are only printed to the server log, not sent.
      email: env.emailEnabled ? 'smtp' : 'simulated',
      messageChannel: env.MESSAGE_CHANNEL,
      payments: env.PAYMENT_PROVIDER,
      // "disabled" means the player card is read-only: no Cloudinary keys, so
      // no upload signature can be issued. Reported here because the keys come
      // from .env, which a running dev server does not reload on its own.
      uploads: env.cloudinaryEnabled ? 'cloudinary' : 'disabled',
      time: new Date().toISOString(),
    });
  });

  /*
   * The sport (ענף) every request works in — see lib/sport-context.ts.
   * Opened after the body parsers, whose stream callbacks would otherwise run
   * outside it. Provider callbacks belong to no sport and stay unscoped.
   */
  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/webhooks') || req.path === '/payments/webhook') return next();
    sportContextMiddleware(req, res, next);
  });

  app.use('/api/auth', authRouter);
  app.use('/api/catalog', catalogRouter);
  /*
    * The club's front door.
    *
    * Everything past here needs an account the club has approved and, apart
    * from the player area, an account that is not a child's. Applied at the
    * mount rather than inside each router so a route added later is covered
    * by default — the failure mode of per-route guards is the route somebody
    * forgets.
    *
    * /api/auth and /api/catalog are deliberately not here: one is how you get
    * a session at all, the other is the public site.
    */
  const members = [requireAuth, requireApproved, denyPlayers];

  /*
   * /api/me is "my account", not "my family", so a player reaches it too:
   * it is where their name and their language live, and blocking it would
   * mean a child could not switch the app to Hebrew. The family data under
   * it — the dashboard, the receipts — is scoped to the caller's own
   * children, of which a player has none.
   */
  app.use('/api/me', [requireAuth, requireApproved], meRouter);
  app.use('/api/children', members, childrenRouter);
  app.use('/api/events', members, eventsRouter);
  app.use('/api/coach', members, coachRouter);
  app.use('/api/players', members, playersRouter);
  app.use('/api/subscriptions', members, subscriptionsRouter);
  app.use('/api/payments', members, paymentsRouter);
  app.use('/api/forms', members, formsRouter);
  app.use('/api/homework', members, homeworkRouter);
  app.use('/api/fitness', members, fitnessRouter);
  app.use('/api/camps', members, campsRouter);
  app.use('/api/admin', members, adminRouter);
  app.use('/api/player', playerRouter);
  // Twilio callbacks. Authenticated by request signature rather than a JWT,
  // so they sit outside every other router's auth middleware.
  app.use('/api/webhooks', webhooksRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
