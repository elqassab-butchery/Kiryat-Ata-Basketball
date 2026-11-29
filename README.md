# עירוני קריית אתא · Ironi Kiryat Ata Basketball — demo

Subscription, practice-schedule, games and payment management for the
**Ironi Kiryat Ata basketball club**.

- **Backend** — Node.js + Express + TypeScript + Prisma + PostgreSQL
- **Frontend** — React 18 + Vite + TypeScript, navy, red and silver from the club crest
- **Language** — Hebrew, RTL
- **Login** — phone number + one-time code by email (`/login`)
- **Sign-up** — new families join at `/signup`: family and children first, then the code; the
  application waits for the club's approval. Each screen links to the other at the foot of its card.
- **Teams & practices** — teams by grade and gender, weekly practice times, halls, schedule changes
- **Games & rides** — fixtures with results (no draws in basketball), league links, away-game rides
- **Players** — player cards with photos/videos, player ID cards, a player login for older kids
- **Homework** — drills per team, ticked off by players
- **Camps** — Passover / summer / other camps (אדמין → פעילות → מחנות, from a template);
  families sign up under אזור אישי → מחנות, with a sibling discount
- **Finance** — prices, sibling discounts, instalments, payments, receipts, yearly comparison
- **Coach salaries** — כספים → שכר מאמנים (main admin): a rate per coach, hours counted
  from the practice schedule, one tap to mark a month paid
- **Forms & consent** — digitally signed forms, marketing consent
- **Messages** — everything the club sends goes by email (`MESSAGE_CHANNEL=email`)

Built from the Motzkin Sport codebase, narrowed to one sport (basketball) and
served at the site root.

---

## Admins and demo logins

| Who | Name | Phone | Can do |
|---|---|---|---|
| Main admin | מנהל ראשי (`ADMIN_NAME`) | 050-111-0000 (`ADMIN_PHONE`) | Everything, incl. coach salaries, site texts and staff |
| Professional admin | אלי הבר | 050-111-0001 | Day-to-day: teams, families, games, finance |
| Demo parent | | 050-222-0001 | A family with two children on two teams |
| Demo player | | 050-333-0001 | The elder child's own login |

With `DEMO_MODE=true` (set in `render.yaml`) the login code is shown on screen.

The seed also makes seven teams with practice times, six players with
illustrated avatars on every team, two homework assignments per team, and a
subscription for every player with a realistic payment history (paid in full,
up to date, part-paid, overdue), so the finance screens have real numbers.

Every team also gets six demo games (two played, four ahead, home and away in
turn), and every away game a ride (הסעה). The same button (משחקים → 🎲 הוספת נתוני
הדגמה) also adds demo coaches with salaries and a Passover camp and two summer
camps with sign-ups. With `DEMO_MODE=true` the server adds them by itself on
its first start (once — `server/src/services/demo-games.ts`).

Demo families get `…@example.com` addresses. That domain can never receive
mail, and the server treats it as a demo address: messages to it are logged as
"sent (demo)" and never handed to the email provider. To show a real email
arriving, put your own address on one demo family (אדמין → הורים וצוות → edit).

### Under the hood: one sport on a per-sport model

The data model came from a multi-sport club and is kept as is, so every
feature works unchanged: a `Sport` table with a single row (`basketball`), and
`Season.sportId` tying teams, prices, enrolments, payments, practices and
events to it. `server/src/prisma.ts` scopes every query to the request's sport.

The client always sends `X-Sport: basketball` (`client/src/lib/sportRoute.ts`)
and never shows it in the address bar. Old `/basketball/...` links are
rewritten to the root. Sport pickers and switchers appear only when more than
one sport exists, so they stay hidden.

---

## Run locally

```bash
cd server && cp .env.example .env   # set DATABASE_URL / DIRECT_URL
cd ..
npm install
npm run db:migrate    # or: npm run db:deploy -w server
npm run db:seed       # basketball, admins, teams, prices, schedule
npm run dev           # API :4000, web :5173
```

With `OTP_DEV_MODE=true` (local database only) the login code is printed in
the server console and pre-filled on screen.

Free hosted Postgres: https://neon.tech (use the pooled string for
`DATABASE_URL`, the direct one for `DIRECT_URL`, and drop
`&channel_binding=require`).

---

## Deploy (Render + Vercel)

- **API → Render**: New → Blueprint → this repo (`render.yaml`, service
  `kiryat-ata-api`). Fill `DATABASE_URL`, `DIRECT_URL`, `CORS_ORIGINS` (the Vercel
  URL) and `ADMIN_EMAIL`. Migrations run on every deploy.
- **Seed once** against the hosted database from your machine:
  `I_KNOW_THIS_IS_A_REMOTE_DB=yes npm run db:seed` with `server/.env` pointing
  at it.
- **Web → Vercel**: root `client/`, env `VITE_API_URL=https://kiryat-ata-api.onrender.com`
  (update `connect-src` in `client/vercel.json` if the Render URL differs).
- **Email** — see "Email" below. Without a provider, production refuses to
  send login codes (unless `DEMO_MODE=true`).

---

## Email

Everything the club sends goes by email: login codes, practice changes, games,
announcements, payment reminders, receipts, and registration news — to
families, and to admins.

**Who gets what**

- A family: at the address on their account. A new family signing up types
  their address on the login screen; the code goes there, and the account is
  created with that address (the code proves they can read it).
- An existing account with no address on file cannot receive a code. The
  login screen tells them to contact the club, and an admin adds the address.
  (Accepting whatever address is typed would let anyone who knows a phone
  number take over that family's account.)
- New-registration and duplicate-child alerts: the club's admins and every
  address in `ADMIN_EMAIL`. Admin addresses are set on
  their accounts (מאמנים ואדמינים).
- A family with no address is listed in the message log as failed, "אין
  כתובת מייל בחשבון", so the club can see who still needs one.

**Turning it on (Render)** — set on the `kiryat-ata-api` service:

| Key | Value |
|---|---|
| `MESSAGE_CHANNEL` | `email` (already in `render.yaml`) |
| `BREVO_API_KEY` *or* `RESEND_API_KEY` | from the provider |
| `MAIL_FROM` | `עירוני קריית אתא <address-the-provider-verified>` |
| `ADMIN_EMAIL` | the club's shared inbox(es), comma-separated |
| `PUBLIC_SITE_URL` | the Vercel URL (links and the logo in emails) |
| `DEMO_MODE` | `false` once real families use it |

Render blocks outbound SMTP, so use Brevo (verify one sender address by
clicking a link — works the same day) or Resend (verify the club's domain —
mail then comes from the club's own address). Check it from the admin panel:
תקשורת → יומן הודעות → בדיקת אימייל.

WhatsApp is still in the code: `MESSAGE_CHANNEL=whatsapp` plus the `TWILIO_*`
settings switches back to it.

---

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | API and web app together |
| `npm run build` | Production build of both |
| `npm run db:migrate` | Apply schema changes (local DB) |
| `npm run db:seed` | Seed / top up teams and reference data (safe to re-run) |
| `npm run db:studio` | Browse the database |
| `npm run check:billing -w server` | Instalment maths checks |

## Project layout

```
server/
  prisma/schema.prisma      all tables (Sport, Season, Group, ...)
  prisma/seed.ts            admins, season, teams, prices, site text
  src/
    prisma.ts               Prisma client + per-sport scoping extension
    lib/sport-context.ts    the request's sport (AsyncLocalStorage)
    services/sports.ts      sports list + X-Sport middleware
    middleware/auth.ts      requireAuth pins staff to their sport
    routes/                 auth  catalog  me  children  ...  admin/*
client/
  src/
    lib/sportRoute.ts       the single sport (basketball), served at /
    hooks/useSport.ts       current sport + switching
    components/SportPicker  login tiles, header switcher, badge
    i18n/he.ts              every UI string (Hebrew)
    components/DoodleCrewFooter.tsx  footer, adapted from 21st.dev
    styles/theme.css        navy/red/silver palette from the crest + animations
.claude/skills/ui-ux-pro-max  UI/UX design-guidance skill (MIT)
```
