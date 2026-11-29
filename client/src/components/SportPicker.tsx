import { useTranslation } from 'react-i18next';
import type { Sport } from '../api/types';
import { useSport } from '../hooks/useSport';

/**
 * The club's sports as a grid of tiles — used on the login screen, where the
 * family or admin says which sport (ענף) they are entering.
 */
export function SportPicker({ value, onChange }: { value: string | null; onChange: (sportId: string) => void }) {
  const { t } = useTranslation();
  const { sports, sportName } = useSport();

  if (sports.length === 0) return null;

  return (
    <fieldset className="sport-picker">
      <legend className="field-label">{t('sports.choose')}</legend>
      <div className="sport-grid" role="radiogroup" aria-label={t('sports.choose')}>
        {sports.map((sport, index) => (
          <button
            key={sport.id}
            type="button"
            role="radio"
            aria-checked={value === sport.id}
            className={`sport-tile${value === sport.id ? ' is-selected' : ''}`}
            style={{ '--sport-color': sport.color, '--i': index } as React.CSSProperties}
            onClick={() => onChange(sport.id)}
          >
            <span className="sport-tile-icon" aria-hidden>
              {sport.icon}
            </span>
            <span className="sport-tile-name">{sportName(sport)}</span>
          </button>
        ))}
      </div>
      <p className="muted small" style={{ margin: '8px 0 0' }}>
        {t('sports.chooseHint')}
      </p>
    </fieldset>
  );
}

/// A sport's icon and name as a small pill.
export function SportBadge({ sport, label }: { sport: Sport | null; label?: string }) {
  const { sportName } = useSport();
  if (!sport) return null;
  return (
    <span className="sport-badge" style={{ '--sport-color': sport.color } as React.CSSProperties}>
      <span aria-hidden>{sport.icon}</span>
      {label ? <span className="sport-badge-label">{label}</span> : null}
      <span>{sportName(sport)}</span>
    </span>
  );
}

/**
 * The header's sport control.
 *
 * Offered to whoever may switch — the super admin and families. A sport admin
 * or coach sees their sport as a fixed badge: the server pins them to it, so a
 * picker would only promise something it cannot do.
 */
export function SportSwitcher({ canSwitch, compact = false }: { canSwitch: boolean; compact?: boolean }) {
  const { t } = useTranslation();
  const { sports, sport, sportId, setSport, sportName } = useSport();

  // A single-sport club has nothing to switch to or label.
  if (sports.length <= 1) return null;
  if (!canSwitch) return <SportBadge sport={sport} />;

  return (
    <label className={`sport-switcher${compact ? ' is-compact' : ''}`}>
      <span className="sr-only">{t('sports.switchTo')}</span>
      <select value={sportId ?? ''} onChange={(event) => setSport(event.target.value)} aria-label={t('sports.switchTo')}>
        {sports.map((s) => (
          <option key={s.id} value={s.id}>
            {s.icon} {sportName(s)}
          </option>
        ))}
      </select>
    </label>
  );
}
