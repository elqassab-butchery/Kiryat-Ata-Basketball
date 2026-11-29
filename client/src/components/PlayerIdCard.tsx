import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Grade, PlayerTeam } from '../api/types';
import { useLocalized, contrastText, initials } from '../hooks/useLocalized';

/**
 * The כרטיס שחקן itself — banner, portrait and the facts printed on it.
 *
 * Shared rather than drawn twice, because two screens show the same card to
 * different people: staff open it from the roster, and a child with a login
 * of their own opens it as the first thing in their area. A child asking to
 * see their card means this card, not a summary of it.
 *
 * The parts that differ are passed in. Staff get upload and delete controls
 * under the portrait and the guardian among the facts; a child gets neither,
 * and not because the markup is hidden — the API never sends a player the
 * guardian in the first place.
 */
export function PlayerIdCard({
  player,
  photoActions,
  extraFacts,
}: {
  player: {
    firstName: string;
    lastName: string;
    photoUrl: string | null;
    birthDate: string | null;
    age: number | null;
    grade: Grade;
    teams: PlayerTeam[];
  };
  /// Rendered under the portrait: whatever this viewer may do to it.
  photoActions?: ReactNode;
  /// Extra rows at the end of the facts list.
  extraFacts?: ReactNode;
}) {
  const { t } = useTranslation();
  const { pick, date, grade } = useLocalized();

  const team = player.teams[0];
  // The card takes the team's colour, so it is recognisable as that team's
  // across a room.
  const accent = team?.color ?? '#F79420';

  return (
    <div className="player-card">
      <div className="player-card-banner" style={{ background: accent, color: contrastText(accent) }}>
        <span className="player-card-club">{t('common.appShort')}</span>
        <span className="player-card-label">{t('players.cardTitle')}</span>
      </div>

      <div className="player-card-body">
        <div className="player-card-photo">
          {player.photoUrl ? (
            <img src={player.photoUrl} alt={`${player.firstName} ${player.lastName}`} />
          ) : (
            <span className="player-card-initials" style={{ background: accent, color: contrastText(accent) }}>
              {initials(player.firstName, player.lastName)}
            </span>
          )}
          {photoActions}
        </div>

        <dl className="player-card-facts">
          <div>
            <dt>{t('players.fullName')}</dt>
            <dd className="player-card-name">
              {player.firstName} {player.lastName}
            </dd>
          </div>

          {/* Team names run long ("ניצנים — גן חובה, א, ב"), so this
              fact takes the full width of the grid rather than one column. */}
          <div className="fact-wide">
            <dt>{t('players.team')}</dt>
            <dd>
              {player.teams.length > 0 ? (
                <div className="player-card-teams">
                  {player.teams.map((row) => (
                    <span key={row.id} className="badge" style={{ background: `${row.color}22`, color: 'var(--ink)' }}>
                      <span className="dot" style={{ background: row.color }} />
                      {pick(row, 'name')}
                    </span>
                  ))}
                </div>
              ) : (
                <span className="muted">{t('players.noTeam')}</span>
              )}
            </dd>
          </div>

          <div>
            <dt>{t('players.dob')}</dt>
            <dd>
              {player.birthDate ? date(player.birthDate) : <span className="muted">{t('players.noDob')}</span>}
              {player.age !== null ? (
                <span className="muted small"> · {t('players.yearsOld', { count: player.age })}</span>
              ) : null}
            </dd>
          </div>

          <div>
            <dt>{t('players.grade')}</dt>
            <dd>{grade(player.grade)}</dd>
          </div>

          {team?.coachName ? (
            <div>
              <dt>{t('players.coach')}</dt>
              <dd>{team.coachName}</dd>
            </div>
          ) : null}

          {extraFacts}
        </dl>
      </div>
    </div>
  );
}
