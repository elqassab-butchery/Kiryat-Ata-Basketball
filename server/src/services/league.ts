import { prisma } from '../prisma';
import { getActiveSeason } from './season';

/**
 * Copies each team's league games from the association's site into the club's
 * own games list, so the coach's "upcoming games" and the families' ride
 * sign-up are filled in without anyone typing a season of fixtures by hand.
 *
 * ibasketball.co.il is WordPress with SportsPress, which publishes its games
 * as JSON. The team page the admin pastes (…/team/13523-…) is not the
 * SportsPress id, so the page itself is read once for the id it embeds.
 *
 * Only what the league decides is written: date, time, home or away, the
 * opponent and the hall. The ride, the notes and whether WhatsApp went out
 * are the club's, and a sync never touches them — nor does it message
 * anyone. Announcing a game stays a button an admin presses.
 */

const SITE = 'https://ibasketball.co.il';
const API = `${SITE}/wp-json/sportspress/v2`;
const HEADERS = { 'User-Agent': 'KiryatAtaBasketball/1.0 (+https://kiryat-ata-basketball.vercel.app)', Accept: 'application/json' };

interface SpEvent {
  id: number;
  /// Israel wall-clock time, "2026-11-01T18:30:00".
  date: string;
  status: string;
  teams: number[];
  venues: number[];
}

export interface LeagueSyncResult {
  teams: number;
  created: number;
  updated: number;
  removed: number;
  errors: string[];
}

async function getJson<T>(url: string): Promise<{ body: T; totalPages: number }> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return { body: (await res.json()) as T, totalPages: Number(res.headers.get('x-wp-totalpages') ?? 1) };
}

/// WordPress renders titles with entities: "&#8211;", "&quot;".
function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

/// The SportsPress team id behind a team page, read from the page itself.
async function resolveTeamId(leagueUrl: string): Promise<number> {
  const res = await fetch(leagueUrl, { headers: { ...HEADERS, Accept: 'text/html' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${res.status} ${leagueUrl}`);
  const match = (await res.text()).match(/sportspress\/v2\/teams\/(\d+)/);
  if (!match) throw new Error(`no team id on ${leagueUrl}`);
  return Number(match[1]);
}

async function fetchEvents(teamId: number): Promise<SpEvent[]> {
  const events: SpEvent[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const { body, totalPages } = await getJson<SpEvent[]>(`${API}/events?teams=${teamId}&per_page=100&page=${page}`);
    events.push(...body);
    if (page >= totalPages) break;
  }
  return events;
}

/// Names by id, one request each, shared across every team in a run.
function nameLookup(kind: 'teams' | 'venues') {
  const cache = new Map<number, Promise<string | null>>();
  return (id: number | undefined): Promise<string | null> => {
    if (!id) return Promise.resolve(null);
    if (!cache.has(id)) {
      cache.set(
        id,
        getJson<{ title?: { rendered: string }; name?: string }>(`${API}/${kind}/${id}`)
          .then(({ body }) => decodeEntities(body.title?.rendered ?? body.name ?? '') || null)
          .catch(() => null)
      );
    }
    return cache.get(id)!;
  };
}

export async function syncLeagueGames(): Promise<LeagueSyncResult> {
  const result: LeagueSyncResult = { teams: 0, created: 0, updated: 0, removed: 0, errors: [] };

  const season = await getActiveSeason();
  if (!season) return result;

  const groups = await prisma.group.findMany({
    where: { seasonId: season.id, isActive: true, leagueUrl: { not: null } },
    select: { id: true, nameHe: true, leagueUrl: true },
  });

  const teamName = nameLookup('teams');
  const venueName = nameLookup('venues');
  // Two of the club's groups can share one league team; read it once.
  const teamIds = new Map<string, Promise<number>>();
  const eventsByTeam = new Map<number, Promise<SpEvent[]>>();

  for (const group of groups) {
    try {
      const url = group.leagueUrl!;
      if (!teamIds.has(url)) teamIds.set(url, resolveTeamId(url));
      const teamId = await teamIds.get(url)!;
      if (!eventsByTeam.has(teamId)) eventsByTeam.set(teamId, fetchEvents(teamId));

      // This season's games only; the same team page lists earlier seasons.
      const games = (await eventsByTeam.get(teamId)!).filter((e) => {
        const day = new Date(`${e.date.slice(0, 10)}T00:00:00Z`);
        return e.status !== 'trash' && day >= season.startDate && day <= season.endDate;
      });

      const existing = await prisma.event.findMany({
        where: { groupId: group.id, externalId: { not: null } },
        select: { id: true, externalId: true, type: true, date: true, time: true, opponentHe: true, locationHe: true, _count: { select: { rides: true } } },
      });
      const byExternal = new Map(existing.map((e) => [e.externalId!, e]));
      const seen = new Set<string>();

      for (const game of games) {
        const externalId = `ib:${game.id}`;
        seen.add(externalId);

        const isHome = game.teams[0] === teamId;
        const opponentId = game.teams.find((id) => id !== teamId);
        const data = {
          type: isHome ? ('HOME_GAME' as const) : ('AWAY_GAME' as const),
          // Stored as the calendar day at UTC midnight with the time beside
          // it, the way an admin-typed game is.
          date: new Date(`${game.date.slice(0, 10)}T00:00:00Z`),
          time: game.date.slice(11, 16),
          opponentHe: await teamName(opponentId),
          locationHe: await venueName(game.venues[0]),
        };

        const current = byExternal.get(externalId);
        if (!current) {
          await prisma.event.create({ data: { ...data, groupId: group.id, externalId } });
          result.created += 1;
        } else if (
          current.type !== data.type ||
          current.date.getTime() !== data.date.getTime() ||
          current.time !== data.time ||
          current.opponentHe !== data.opponentHe ||
          current.locationHe !== data.locationHe
        ) {
          await prisma.event.update({ where: { id: current.id }, data });
          result.updated += 1;
        }
      }

      // A game the league dropped goes too — unless it is already past, or a
      // family has answered its ride, which the club would want to see.
      const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
      const gone = existing.filter((e) => !seen.has(e.externalId!) && e.date >= today && e._count.rides === 0);
      if (gone.length) {
        await prisma.event.deleteMany({ where: { id: { in: gone.map((e) => e.id) } } });
        result.removed += gone.length;
      }

      result.teams += 1;
    } catch (err) {
      result.errors.push(`${group.nameHe}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return result;
}

const SYNC_EVERY_MS = 6 * 60 * 60 * 1000;
let lastSync = 0;

/// For the hourly tick: a few times a day is plenty for a fixture list.
export async function syncLeagueGamesIfDue(): Promise<LeagueSyncResult | null> {
  if (Date.now() - lastSync < SYNC_EVERY_MS) return null;
  lastSync = Date.now();
  return syncLeagueGames();
}
