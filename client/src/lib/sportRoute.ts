/*
 * Ironi Kiryat Ata is a basketball club: one sport, served at the site root.
 *
 * The data model underneath still carries a sport on every season (it came
 * from a multi-sport codebase, and the server scopes every query by it), so
 * the client keeps naming it — always 'basketball' — on every request. The
 * address bar never shows it: `/app`, `/admin`, `/login` live at the root.
 *
 * The helpers keep their multi-sport shape so callers need not change; every
 * one of them resolves to the single sport.
 */
export const SPORT_ID = 'basketball';
export const SPORT_SLUGS = [SPORT_ID] as const;

/// Old links (emails sent with /basketball/... in them) still work: the
/// prefix is dropped before the router sees the address.
export const LEGACY_PREFIX = `/${SPORT_ID}`;

export function isSportSlug(value: string | undefined | null): value is string {
  return value === SPORT_ID;
}

/// The sport the app works in — always the one.
export function sportFromPath(_pathname?: string): string {
  return SPORT_ID;
}

/// The current path, with query and hash: `/admin/groups?x=1`.
export function innerPath(): string {
  const { pathname, search, hash } = window.location;
  return `${pathname || '/'}${search}${hash}`;
}

export function sportUrl(_sportId: string, inner = '/'): string {
  return inner.startsWith('/') ? inner : `/${inner}`;
}

/// A full page load to a path in the site.
export function goToSport(sportId: string, inner: string = innerPath()): void {
  window.location.assign(sportUrl(sportId, inner));
}
