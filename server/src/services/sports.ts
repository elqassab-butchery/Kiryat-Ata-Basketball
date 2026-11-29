import type { NextFunction, Request, Response } from 'express';
import type { Sport } from '@prisma/client';
import { rawPrisma } from '../prisma';
import { sportStorage } from '../lib/sport-context';

/*
 * The club's sports. Five rows that change perhaps once a year, read on every
 * request — so they are cached briefly rather than queried each time.
 */
let cache: { at: number; sports: Sport[] } | null = null;
const TTL_MS = 60_000;

export async function listSports(): Promise<Sport[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.sports;
  const sports = await rawPrisma.sport.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } });
  cache = { at: Date.now(), sports };
  return sports;
}

export function clearSportsCache(): void {
  cache = null;
}

export async function isKnownSport(id: string | null | undefined): Promise<boolean> {
  if (!id) return false;
  return (await listSports()).some((sport) => sport.id === id);
}

/// The sport a request falls back to when it names none: the first one.
export async function defaultSportId(): Promise<string | null> {
  return (await listSports())[0]?.id ?? null;
}

/**
 * Opens the sport context for an API request.
 *
 * The client names the sport it is browsing in the X-Sport header. Anything
 * unknown falls back to the club's first sport, so a request is never left
 * unscoped by accident. requireAuth later pins staff to their own sport,
 * whatever the header says (see middleware/auth.ts).
 */
export function sportContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const requested = req.header('x-sport')?.trim() || null;

  Promise.all([isKnownSport(requested), defaultSportId()])
    .then(([known, fallback]) => {
      sportStorage.run({ sportId: known ? requested : fallback, staff: false, explicit: known }, () => next());
    })
    .catch(next);
}
