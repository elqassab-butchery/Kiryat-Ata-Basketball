import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { matchesName } from '../lib/nameSearch';
import { api } from '../api/client';
import type { PlayersResponse, PlayerSummary } from '../api/types';
import { useLocalized, initials } from '../hooks/useLocalized';
import { Page } from '../components/Layout';
import { Empty, ErrorNote, Loading } from '../components/ui';
import { TeamFilter } from '../components/TeamFilter';

/**
 * The roster — every player card this account may open.
 *
 * What that means depends on who is asking, and the server decides: a parent
 * gets their own children, a coach the players on their teams, an admin
 * everyone. The page itself makes no distinction.
 */

export function PlayerTile({ player }: { player: PlayerSummary }) {
  const { t } = useTranslation();
  const { pick, date } = useLocalized();
  const team = player.teams[0];

  return (
    <Link to={`/players/${player.id}`} className="player-tile">
      <div className="player-tile-photo">
        {player.photoUrl ? (
          <img src={player.photoUrl} alt="" loading="lazy" />
        ) : (
          // No photo yet is the normal case at launch, so the placeholder is a
          // designed state rather than a broken image.
          <span className="player-tile-initials">{initials(player.firstName, player.lastName)}</span>
        )}

        {player.mediaCount > 0 ? (
          <span className="player-tile-clips" title={t('players.clipCount', { count: player.mediaCount })}>
            ▶ {player.mediaCount}
          </span>
        ) : null}
      </div>

      <div className="player-tile-body">
        <strong>
          {player.firstName} {player.lastName}
        </strong>

        {team ? (
          <span className="player-tile-team">
            <span className="dot" style={{ background: team.color }} />
            {pick(team, 'name')}
          </span>
        ) : (
          <span className="muted small">{t('players.noTeam')}</span>
        )}

        <span className="muted small">
          {player.birthDate ? date(player.birthDate) : t('players.noDob')}
          {player.age !== null ? ` · ${t('players.yearsOld', { count: player.age })}` : ''}
        </span>
      </div>
    </Link>
  );
}

export function PlayersPage() {
  const { t } = useTranslation();
  const { pick } = useLocalized();
  const [teamId, setTeamId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const roster = useQuery({
    queryKey: ['players'],
    queryFn: () => api.get<PlayersResponse>('/players'),
  });

  const players = roster.data?.players ?? [];

  // Every team represented in the roster, de-duplicated — the filter is built
  // from the data rather than a separate request.
  const teams = useMemo(() => {
    const seen = new Map<string, PlayerSummary['teams'][number]>();
    for (const player of players) {
      for (const team of player.teams) if (!seen.has(team.id)) seen.set(team.id, team);
    }
    return [...seen.values()].sort((a, b) => pick(a, 'name').localeCompare(pick(b, 'name')));
  }, [players, pick]);

  // Filtering stays client-side: the roster is at most a few hundred rows and
  // already loaded, so a round trip per keystroke would only add latency.
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return players.filter((player) => {
      if (teamId && !player.teams.some((team) => team.id === teamId)) return false;
      return matchesName(player.firstName, player.lastName, needle);
    });
  }, [players, teamId, search]);

  return (
    <Page title={t('players.title')} subtitle={t('players.subtitle')}>
      {roster.isLoading ? <Loading /> : null}
      {roster.error ? <ErrorNote error={roster.error} /> : null}

      {roster.data ? (
        <>
          <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 18 }}>
            <input
              className="input"
              style={{ maxWidth: 260 }}
              type="search"
              placeholder={t('players.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label={t('common.search')}
            />
            <TeamFilter teams={teams} selectedId={teamId} onSelect={setTeamId} />
          </div>

          {visible.length === 0 ? (
            <Empty icon="🏀" title={players.length === 0 ? t('players.empty') : t('common.noResults')} />
          ) : (
            <div className="player-grid">
              {visible.map((player) => (
                <PlayerTile key={player.id} player={player} />
              ))}
            </div>
          )}
        </>
      ) : null}
    </Page>
  );
}
