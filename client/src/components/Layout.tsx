import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { SportSwitcher } from './SportPicker';
import { useLocalized, initials } from '../hooks/useLocalized';
import { Logo } from './ui';
import { mapHref, profileHref, whatsappHref } from './SocialLinks';
import DoodleCrewFooter, { type FooterLink } from './DoodleCrewFooter';
import { sportFromPath, sportUrl } from '../lib/sportRoute';

interface NavItem {
  to: string;
  label: string;
  /// Only matches when the path is exactly `to` — for "/" and section roots,
  /// which would otherwise stay highlighted on every child route.
  end?: boolean;
}

/**
 * The tabs for the signed-in account, in one place.
 *
 * The header renders these inline on a wide screen and the drawer renders the
 * same array stacked, so the two can never drift apart — a tab added here shows
 * up in both.
 *
 * Each of the three roles gets entirely separate navigation. An admin manages
 * the club, a coach only sees their own teams, and a parent manages their
 * family. An admin gets both links: they are a co-coach of every team, so the
 * coach view is the hands-on slice of what they can already see.
 */
function useNavItems(): NavItem[] {
  const { t } = useTranslation();
  const { user, isAdmin, isCoach, hasFamily } = useAuth();

  const items: NavItem[] = [{ to: '/', label: t('nav.home'), end: true }];

  // The roster is scoped server-side, but only staff need it as a destination
  // of its own — a parent reaches their own child's card from הילדים שלי, and the
  // club's other players are not their business.
  if (user && (isAdmin || isCoach)) {
    items.push({ to: '/players', label: t('nav.players') });
  }

  if (user && isAdmin) items.push({ to: '/admin', label: t('nav.admin') });
  if (user && (isCoach || isAdmin)) items.push({ to: '/coach', label: t('nav.coach') });

  // A child's login has its own small area and none of the family's. They are
  // not a parent with less: there is no family behind the account at all.
  if (user?.role === 'PLAYER') {
    items.push({ to: '/player', label: t('player.title') });
    items.push({ to: '/contact', label: t('nav.contact') });
    return items;
  }

  // Everything a parent can do lives under this one entry — see ParentArea.
  // Offered on family rather than role: staff with a child in the club get the
  // same view every other parent gets, and a coach with none is not shown a
  // personal area that would have nothing in it.
  if (user && hasFamily) items.push({ to: '/app', label: t('nav.dashboard') });

  items.push({ to: '/contact', label: t('nav.contact') });

  return items;
}

/**
 * The slide-in menu.
 *
 * On a phone the tab row no longer fits — a parent alone has eight tabs — so
 * below 900px the links move in here and the hamburger becomes the navigation.
 * Above that the drawer is never shown and the inline row is used instead.
 */
function NavDrawer({ items, onClose }: { items: NavItem[]; onClose: () => void }) {
  const { t } = useTranslation();
  const { user, signOut, isSuperAdmin } = useAuth();
  const navigate = useNavigate();

  // Escape closes it, and the page behind must not scroll while it is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  const handleSignOut = async () => {
    onClose();
    await signOut();
    navigate('/');
  };

  return (
    <div className="drawer-backdrop" onClick={onClose} role="presentation">
      <nav
        className="drawer"
        onClick={(e) => e.stopPropagation()}
        aria-label={t('nav.menu')}
      >
        <div className="drawer-head">
          <Link to="/" className="brand" onClick={onClose}>
            <Logo size={34} />
            <span className="brand-text">
              <span>{t('common.appShort')}</span>
              <small>{t('common.appName')}</small>
            </span>
          </Link>

          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            ✕
          </button>
        </div>

        <div className="drawer-links">
          {items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} onClick={onClose}>
              {item.label}
            </NavLink>
          ))}
        </div>

        <div className="drawer-foot">
          <SportSwitcher canSwitch={isSuperAdmin} />

          {user ? (
            <>
              <Link to="/app/profile" className="btn btn-ghost btn-block" onClick={onClose}>
                {t('nav.profile')}
              </Link>
              <button
                type="button"
                className="btn btn-ghost btn-block"
                style={{ color: 'var(--danger)' }}
                onClick={handleSignOut}
              >
                {t('nav.logout')}
              </button>
            </>
          ) : (
            <Link to="/login" className="btn btn-primary btn-block" onClick={onClose}>
              {t('nav.login')}
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}

export function Header() {
  const { t } = useTranslation();
  const { user, signOut, isSuperAdmin, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const items = useNavItems();

  // Navigating away closes the drawer — without this, following a link leaves
  // it covering the page it just opened.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/');
  };

  return (
    <header className="header">
      <div className="container header-inner">
        <button
          type="button"
          className="hamburger"
          onClick={() => setDrawerOpen(true)}
          aria-label={t('nav.menu')}
          aria-expanded={drawerOpen}
        >
          <span />
          <span />
          <span />
        </button>

        <Link to="/" className="brand">
          <Logo />
          <span className="brand-text">
            <span>{t('common.appShort')}</span>
            <small>{t('common.appName')}</small>
          </span>
        </Link>

        <nav className="nav">
          {items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end}>
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="spacer" />
        {/* The sport (ענף) in force. Fixed for a sport admin or coach. */}
        <span className="hide-sm">
          <SportSwitcher canSwitch={isSuperAdmin} />
        </span>

        {user ? (
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="child-chip"
              onClick={() => setMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <span className="avatar">{initials(user.fullName)}</span>
              <span className="hide-sm">{user.fullName.split(' ')[0]}</span>
            </button>

            {menuOpen ? (
              <>
                {/* Click-away catcher */}
                <div style={{ position: 'fixed', inset: 0, zIndex: 9 }} onClick={() => setMenuOpen(false)} />
                <div
                  className="card"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 8px)',
                    insetInlineEnd: 0,
                    minWidth: 200,
                    zIndex: 10,
                    padding: 8,
                    boxShadow: 'var(--shadow-lg)',
                  }}
                >
                  {isAdmin ? (
                    <div className="muted small" style={{ padding: '6px 12px' }}>
                      {isSuperAdmin ? `⭐ ${t('sports.superAdmin')}` : t('sports.sportAdmin')}
                    </div>
                  ) : null}
                  <Link
                    to="/app/profile"
                    className="btn btn-ghost btn-block"
                    style={{ justifyContent: 'flex-start', border: 0 }}
                    onClick={() => setMenuOpen(false)}
                  >
                    {t('nav.profile')}
                  </Link>
                  <button
                    type="button"
                    className="btn btn-ghost btn-block"
                    style={{ justifyContent: 'flex-start', border: 0, color: 'var(--danger)' }}
                    onClick={handleSignOut}
                  >
                    {t('nav.logout')}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <Link to="/login" className="btn btn-primary btn-sm">
            {t('nav.login')}
          </Link>
        )}
      </div>

      {drawerOpen ? <NavDrawer items={items} onClose={() => setDrawerOpen(false)} /> : null}
    </header>
  );
}

/**
 * The club's registered name, exactly as filed with רשם העמותות.
 *
 * Kept verbatim in both languages — it identifies a legal entity, so
 * translating it would make it a different name. And kept in full: Meta's
 * business verification checks for the whole registered string, so shortening
 * this for tidiness breaks verification. (Demo placeholder until the real
 * registered name is filed.)
 */
const LEGAL_NAME = 'עמותת עירוני קריית אתא (ע"ר) — דמו';

/**
 * The site footer.
 *
 * Carries the club's real contact details rather than a bare copyright line —
 * for most visitors the footer is where they look for a phone number, and it is
 * on every page. Everything is optional: a channel the admin has not filled in
 * simply does not appear.
 */
export function Footer({
  clubName,
  phone,
  email,
  whatsapp,
  instagram,
  facebook,
  address,
  mapUrl,
}: {
  clubName?: string;
  phone?: string;
  email?: string;
  whatsapp?: string;
  instagram?: string;
  facebook?: string;
  address?: string;
  mapUrl?: string;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const pretty = (phone ?? '').replace(/\D/g, '').replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');
  const name = clubName || t('common.appName');
  // The footer's links are plain anchors, so they carry the sport's address.
  const sport = sportFromPath();
  const here = (path: string) => (sport ? sportUrl(sport, path) : path);

  const contactLinks: FooterLink[] = [
    ...(phone ? [{ label: pretty, href: `tel:${phone}` }] : []),
    ...(email ? [{ label: email, href: `mailto:${email}` }] : []),
    ...(address ? [{ label: `📍 ${address}`, href: mapHref(mapUrl) ?? undefined }] : []),
    { label: t('nav.contact'), href: here('/contact') },
  ];
  const socialLinks: FooterLink[] = [
    { label: 'WhatsApp', href: whatsappHref(whatsapp) ?? undefined },
    { label: 'Instagram', href: profileHref(instagram, 'instagram.com') ?? undefined },
    { label: 'Facebook', href: profileHref(facebook, 'facebook.com') ?? undefined },
  ].filter((link) => link.href);

  return (
    <DoodleCrewFooter
      className="site-footer"
      wordmark="KIRYAT ATA"
      brand={name}
      logoSrc="/kiryat-ata-logo.png"
      blurb={t('footer.blurb')}
      tagline={t('footer.tagline')}
      columns={[
        {
          title: t('footer.club'),
          links: [
            { label: t('nav.home'), href: here('/') },
            { label: t('home.groupsTitle'), href: here('/#groups') },
            { label: user ? t('home.myAreaCta') : t('nav.login'), href: here(user ? '/app' : '/login') },
          ],
        },
        { title: t('contact.details'), links: contactLinks },
        ...(socialLinks.length ? [{ title: t('contact.follow'), links: socialLinks }] : []),
      ]}
      actions={[
        ...(whatsappHref(whatsapp)
          ? [{ label: t('footer.whatsapp'), href: whatsappHref(whatsapp)!, icon: 'heart' as const, variant: 'outline' as const }]
          : []),
        {
          label: user ? t('home.myAreaCta') : t('home.joinCta'),
          href: here(user ? '/app' : '/login'),
          icon: 'star' as const,
          variant: 'solid' as const,
        },
      ]}
      copyright={`© ${new Date().getFullYear()} ${name} · ${LEGAL_NAME}`}
      legal={[{ label: t('a11y.statementLink'), href: here('/accessibility') }]}
      socials={[]}
      backToTopLabel={t('footer.backToTop')}
      crew={[
        { kind: 'kid', letter: 0, seat: 'front', offset: -0.3, name: t('footer.crew.kid'), says: t('footer.says.kid') },
        { kind: 'bird', letter: 1, seat: 'top', offset: 0.02, name: t('footer.crew.bird'), says: t('footer.says.bird') },
        { kind: 'yeti', letter: 3, seat: 'front', offset: 0.1, scale: 0.9, name: t('footer.crew.yeti'), says: t('footer.says.yeti') },
        { kind: 'ghost', letter: 4, seat: 'behind', offset: 0, name: t('footer.crew.ghost'), says: t('footer.says.ghost') },
        { kind: 'cat', letter: 6, seat: 'front', offset: 0.4, flip: true, name: t('footer.crew.cat'), says: t('footer.says.cat') },
      ]}
      doodles={['star', 'heart', 'bolt', 'sparkle', 'star', 'plane']}
      palette={{ background: '#f3f5fb', ink: '#1d3178', accent: '#e31218' }}
      fontFamily="'Rubik', 'Arial Black', system-ui, sans-serif"
      serifFamily="var(--font-he)"
    />
  );
}

export function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <Header />
      <main>{children}</main>
    </>
  );
}

export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="page">
      <div className="container">
        <div className="page-head">
          <div>
            <h1>{title}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {actions ? <div className="row">{actions}</div> : null}
        </div>
        {children}
      </div>
    </div>
  );
}
