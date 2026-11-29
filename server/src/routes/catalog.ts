import { Router } from 'express';
import { prisma } from '../prisma';
import { ON_THE_TEAM } from '../services/enrolment';
import { asyncHandler } from '../lib/http';
import { serialize } from '../lib/serialize';
import { getActiveSeason } from '../services/season';
import { listSports } from '../services/sports';
import { currentSportId } from '../lib/sport-context';

/**
 * Everything the public site and the registration form need, with no login.
 */
export const catalogRouter = Router();

// GET /api/catalog/sports — the club's sports (ענפים), for the pickers.
catalogRouter.get(
  '/sports',
  asyncHandler(async (_req, res) => {
    res.json(serialize({ sports: await listSports(), current: currentSportId() }));
  })
);

// GET /api/catalog — the active season with its groups, prices and schedule.
catalogRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const season = await getActiveSeason();

    if (!season) {
      res.json({ sportId: currentSportId(), season: null, groups: [], pricePlans: [] });
      return;
    }

    const [groups, pricePlans] = await Promise.all([
      prisma.group.findMany({
        where: { seasonId: season.id, isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { nameAr: 'asc' }],
        include: {
          practices: { where: { isActive: true }, orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }] },
          pricePlan: true,
          _count: { select: { enrollments: { where: ON_THE_TEAM } } },
        },
      }),
      prisma.pricePlan.findMany({ where: { seasonId: season.id, isActive: true }, orderBy: { annualAmount: 'asc' } }),
    ]);

    res.json(
      serialize({
        sportId: currentSportId(),
        season,
        // The coach's personal number stays with the club's staff screens; the
        // public site lists the team, not how to phone its coach. The league
        // page is for the team's own families, so it stays out too.
        groups: groups.map(({ coachPhone: _coachPhone, leagueUrl: _leagueUrl, ...group }) => ({
          ...group,
          enrolledCount: group._count.enrollments,
          spotsLeft: Math.max(0, group.capacity - group._count.enrollments),
          _count: undefined,
        })),
        pricePlans,
      })
    );
  })
);

const PUBLIC_SETTINGS = ['club', 'contact', 'hero', 'about', 'payment_instructions', 'registration', 'terms'] as const;

// GET /api/catalog/settings — admin-editable site content (club name, contact...).
catalogRouter.get(
  '/settings',
  asyncHandler(async (_req, res) => {
    // Only the keys the public site renders. The admin can store any key, and
    // without this list anything saved there would be readable by anyone.
    const settings = await prisma.siteSetting.findMany({ where: { key: { in: [...PUBLIC_SETTINGS] } } });
    const map: Record<string, unknown> = {};
    for (const setting of settings) map[setting.key] = setting.value;
    res.json(map);
  })
);

// GET /api/catalog/announcements — published, public announcements.
catalogRouter.get(
  '/announcements',
  asyncHandler(async (_req, res) => {
    const announcements = await prisma.announcement.findMany({
      where: { audience: 'ALL', publishedAt: { not: null, lte: new Date() } },
      orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
      take: 20,
    });
    res.json(serialize(announcements));
  })
);
