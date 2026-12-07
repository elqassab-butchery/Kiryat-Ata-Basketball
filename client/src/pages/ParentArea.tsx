import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

/**
 * The shell every parent screen sits inside.
 *
 * A parent used to reach six separate top-level links — dashboard, children,
 * practices, games, payments, forms — sitting in the same bar as the public
 * pages. That made the header long enough to wrap on a phone and gave no sense
 * that those six were one family's own area rather than six unrelated places.
 *
 * Now the header carries one entry, האזור האישי, and the six live here as
 * tabs. Nothing about a parent's world is anywhere else: a parent has no reason
 * to see the club's roster, its finances or anyone else's children, so this is
 * the whole of what they can do.
 *
 * Practices and games share a tab because a parent thinks in terms of "when do
 * we need to be somewhere", not in terms of which database table holds it.
 */
// What a parent comes for first — their children's games, payments and the
// homework the children were given — then the rest of the family's area.
const TABS = [
  { to: '/app', key: 'overview', end: true },
  { to: '/app/games', key: 'games' },
  { to: '/app/payments', key: 'payments' },
  { to: '/app/homework', key: 'homework', labelKey: 'homework.tab' },
  { to: '/app/fitness', key: 'fitness', labelKey: 'fitness.tab' },
  { to: '/app/schedule', key: 'schedule' },
  { to: '/app/children', key: 'children' },
  { to: '/app/camps', key: 'camps', labelKey: 'camps.tab' },
  { to: '/app/forms', key: 'forms' },
] as const;

export function ParentArea() {
  const { t } = useTranslation();

  return (
    <>
      <div className="container" style={{ paddingTop: 18 }}>
        <nav className="subtabs" aria-label={t('nav.dashboard')}>
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              // Without `end` the overview tab stays highlighted on every child
              // route, since they all start with /app.
              end={'end' in tab ? tab.end : false}
              className={({ isActive }) => `subtab${isActive ? ' active' : ''}`}
            >
              {t('labelKey' in tab ? tab.labelKey : `parentArea.tabs.${tab.key}`)}
            </NavLink>
          ))}
        </nav>
      </div>

      <Outlet />
    </>
  );
}
