import { AsyncLocalStorage } from 'node:async_hooks';
import { ApiError } from './http';
import { env } from '../env';

/**
 * The sport a request is working in.
 *
 * The data model supports several sports (ענפים), each with its own seasons,
 * teams, prices and admins; Ironi Kiryat Ata runs one, basketball. Rather than thread a sportId through every query, the
 * request carries it here and the Prisma client (see prisma.ts) narrows every
 * sport-owned table to it automatically. A route written later is scoped by
 * default — the failure mode of per-query filters is the query someone forgets.
 *
 * Set up per request by `sportContextMiddleware` from the X-Sport header, and
 * then pinned by requireAuth: a sport admin or coach is always held to their
 * own sport whatever the header says. Background jobs run with no context and
 * see everything, which is what a nightly job wants.
 */
export interface SportContext {
  /// The sport in force, or null for "no sport" (public endpoints that did
  /// not name one, background jobs).
  sportId: string | null;
  /// True once requireAuth has identified staff (ADMIN/COACH). Families and
  /// children are only narrowed to the sport for staff — a parent always sees
  /// their own children, whichever sport they are browsing.
  staff: boolean;
  /// Whether the client named this sport (X-Sport) rather than it being the
  /// fallback, so a family with no choice made lands in their own sport.
  explicit?: boolean;
}

export const sportStorage = new AsyncLocalStorage<SportContext>();

export function currentSport(): SportContext | undefined {
  return sportStorage.getStore();
}

export function currentSportId(): string | null {
  return sportStorage.getStore()?.sportId ?? null;
}

/// Runs `fn` with no sport scoping — for the few lookups that must see across
/// sports (login by phone, the sports list itself).
export function withoutSport<T>(fn: () => T): T {
  return sportStorage.run({ sportId: null, staff: false }, fn);
}

/// Runs `fn` scoped to one sport — for scripts and the seed.
export function withSport<T>(sportId: string, fn: () => T): T {
  return sportStorage.run({ sportId, staff: true }, fn);
}

/// The sport in force, or a 400 when the request did not choose one.
export function requireSportId(): string {
  const sportId = currentSportId();
  if (!sportId) throw ApiError.badRequest('sport_required');
  return sportId;
}

/**
 * A link into the public site (https://site/app/forms). The club runs one
 * sport, served at the site root, so links carry no sport prefix. The
 * parameter stays for callers written against the multi-sport version.
 */
export function siteUrl(path: string, _sportId: string | null = currentSportId()): string {
  const base = env.PUBLIC_SITE_URL.replace(/\/+$/, '');
  const tail = path.startsWith('/') ? path : `/${path}`;
  return `${base}${tail}`;
}
