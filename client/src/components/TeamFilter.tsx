import { useTranslation } from 'react-i18next';
import { useLocalized } from '../hooks/useLocalized';

/**
 * The chip row a coach uses to scope a tab to one team, or every team at
 * once. Selecting nothing (null) means "all teams", which is the default.
 */
export function TeamFilter({
  teams,
  selectedId,
  onSelect,
  allowAll = true,
}: {
  teams: { id: string; nameAr: string; nameHe: string; color: string }[];
  selectedId: string | null;
  onSelect: (groupId: string | null) => void;
  /// Some tabs (attendance) only ever work for one team at a time, so the
  /// "all teams" chip would just be a dead end there.
  allowAll?: boolean;
}) {
  const { t } = useTranslation();
  const { pick } = useLocalized();

  // With a single team there is nothing to filter, so the chips are noise —
  // but only when "all teams" is an option. Without it this is not a filter,
  // it is the required selector for whatever comes next, and hiding it leaves
  // the caller demanding a choice it never offered. That is exactly what
  // stopped a coach with one team from taking attendance.
  if (teams.length < 2 && allowAll) return null;
  if (teams.length === 0) return null;

  return (
    <div className="child-switch" role="tablist" aria-label={t('coach.filterByTeam')}>
      {allowAll ? (
        <button
          type="button"
          role="tab"
          aria-selected={selectedId === null}
          className={`child-chip${selectedId === null ? ' active' : ''}`}
          onClick={() => onSelect(null)}
        >
          {t('coach.allTeams')}
        </button>
      ) : null}

      {teams.map((team) => (
        <button
          key={team.id}
          type="button"
          role="tab"
          aria-selected={selectedId === team.id}
          className={`child-chip${selectedId === team.id ? ' active' : ''}`}
          onClick={() => onSelect(team.id)}
        >
          <span className="dot" style={{ background: team.color }} />
          {pick(team, 'name')}
        </button>
      ))}
    </div>
  );
}
