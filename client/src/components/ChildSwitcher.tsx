import { useTranslation } from 'react-i18next';
import { initials } from '../hooks/useLocalized';
import type { Child } from '../api/types';

/**
 * The filter a parent uses to switch between children. Selecting nothing means
 * "all children", which is the default view.
 */
export function ChildSwitcher({
  children,
  selectedId,
  onSelect,
}: {
  children: Child[];
  selectedId: string | null;
  onSelect: (childId: string | null) => void;
}) {
  const { t } = useTranslation();

  // With a single child there is nothing to switch between.
  if (children.length < 2) return null;

  return (
    <div className="child-switch" role="tablist" aria-label={t('dashboard.filterByChild')}>
      <button
        type="button"
        role="tab"
        aria-selected={selectedId === null}
        className={`child-chip${selectedId === null ? ' active' : ''}`}
        onClick={() => onSelect(null)}
      >
        {t('dashboard.allChildren')}
      </button>

      {children.map((child) => (
        <button
          key={child.id}
          type="button"
          role="tab"
          aria-selected={selectedId === child.id}
          className={`child-chip${selectedId === child.id ? ' active' : ''}`}
          onClick={() => onSelect(child.id)}
        >
          <span className="avatar">{initials(child.firstName, child.lastName)}</span>
          {child.firstName}
        </button>
      ))}
    </div>
  );
}
