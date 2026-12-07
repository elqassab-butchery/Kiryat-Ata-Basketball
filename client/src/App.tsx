import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from './context/AuthContext';
import { Header } from './components/Layout';
import { AccessibilityWidget } from './components/Accessibility';
import { AccessibilityStatementPage } from './pages/AccessibilityStatement';
import { Loading } from './components/ui';

import { HomePage } from './pages/Home';
import { LoginPage } from './pages/Login';
import { SignupPage } from './pages/Signup';
import { CampsPage } from './pages/Camps';
import { DashboardPage } from './pages/Dashboard';
import { ChildrenPage } from './pages/Children';
import { EventsPage } from './pages/Events';
import { PlayersPage } from './pages/Players';
import { PlayerCardPage } from './pages/PlayerCard';
import { ContactPage } from './pages/Contact';
import { PendingPage } from './pages/Pending';
import { PlayerPage } from './pages/Player';
import { SchedulePage } from './pages/Schedule';
import { PaymentsPage } from './pages/Payments';
import { ProfilePage } from './pages/Profile';
import { FormsPage } from './pages/Forms';
import { AdminPage } from './pages/admin/Admin';
import { ParentArea } from './pages/ParentArea';
import { ReceiptPage } from './pages/Receipt';
import { AdminFamilyReceipts } from './pages/admin/FamilyReceipts';
import { CoachPage } from './pages/coach/Coach';
import { HomeworkPage } from './pages/Homework';
import { FitnessPage } from './pages/Fitness';
import type { Role } from './api/types';

/// Where a signed-in user lands by default, and where a role guard sends them
/// away to when they reach an area that is not theirs.
function homeFor(role: Role): string {
  if (role === 'ADMIN') return '/admin';
  if (role === 'COACH') return '/coach';
  if (role === 'PLAYER') return '/player';
  return '/app';
}

/// The waiting screen, for exactly the people who are waiting. An approved
/// family that wanders here is sent on to their own area.
function PendingOnly() {
  const { user, loading, approval } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  // Only ever sends an approved account onward, and only to a page that
  // cannot send it back here.
  if (approval === 'APPROVED') return <Navigate to={homeFor(user.role)} replace />;
  return <PendingPage />;
}

/**
 * Sends anonymous visitors to the login screen, remembering where they wanted
 * to go, and keeps each of the three roles out of the other two's area.
 */
function RequireAuth({
  children,
  adminOnly,
  parentOnly,
  coachOnly,
  playerOnly,
}: {
  children: JSX.Element;
  adminOnly?: boolean;
  parentOnly?: boolean;
  coachOnly?: boolean;
  playerOnly?: boolean;
}) {
  const { user, loading, hasFamily, approval } = useAuth();
  const location = useLocation();

  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;

  /*
   * A family the club has not admitted gets the waiting screen and nothing
   * else, whatever they type in the address bar. The server refuses them too
   * — this only spares them a page of failed requests.
   */
  if (approval !== 'APPROVED') return <Navigate to="/pending" replace />;


  /*
   * An admin can also hold a coaching assignment, so the coach area stays open
   * to both roles rather than being COACH-exclusive.
   *
   * The personal area goes by family rather than by role: a coach or admin
   * whose own child trains here is a parent too and needs it, while a coach
   * with no children in the club would only find empty screens asking about
   * sons they do not have. hasFamily is true for every PARENT — that screen is
   * where a new one adds their first child — and for staff who actually have
   * children on file.
   */
  const allowed = adminOnly
    ? user.role === 'ADMIN'
    : parentOnly
      ? hasFamily
      : coachOnly
        ? user.role === 'COACH' || user.role === 'ADMIN'
        : playerOnly
          ? // The child's own area, and the one page a player is here for.
            // It needs saying explicitly: the default below excludes them,
            // so without this the guard turned a player away from the only
            // screen built for them and left them on the public home page.
            user.role === 'PLAYER'
          : // Everywhere else that needs an account. A player's login is not
            // a lesser parent account — there is no family behind it.
            user.role !== 'PLAYER';
  /*
   * Never bounce a page to itself.
   *
   * homeFor(PARENT) is /app, which is a parentOnly route, so a parent judged
   * not to have a family was redirected from /app to /app — a loop that
   * renders nothing at all and looks like the site is broken. The home page
   * is the one destination that turns nobody away.
   */
  if (!allowed) {
    const home = homeFor(user.role);
    return <Navigate to={home === location.pathname ? '/' : home} replace />;
  }

  return children;
}

export function App() {
  const { loading } = useAuth();
  const { t } = useTranslation();

  return (
    <>
      {/* First thing in the tab order: a keyboard or screen-reader user can
          jump straight past the header instead of walking every nav link on
          every page. Visible only while focused. */}
      <a className="skip-link" href="#main">
        {t('a11y.skipToContent')}
      </a>

      <Header />
      {/* Global: the adjustments apply to every page, including ones added
          later, so it is mounted once here rather than per screen. */}
      <AccessibilityWidget />

      {/* The landmark that skip link points at, and the one screen readers use
          to find the page's actual content. */}
      <main id="main">
      {loading ? (
        <Loading />
      ) : (
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/contact" element={<ContactPage />} />

          {/* Outside RequireAuth's approval gate, which redirects here — a
              guard that sent a pending family to the page it guards would
              bounce them forever. It checks the session itself. */}
          <Route path="/pending" element={<PendingOnly />} />

          <Route
            path="/player"
            element={
              <RequireAuth playerOnly>
                <PlayerPage />
              </RequireAuth>
            }
          />

          {/*
            The player cards are open to any signed-in account but never to an
            anonymous visitor: these are minors, and the server scopes the
            roster to what the caller is entitled to see — own children for a
            parent, own teams for a coach, everyone for an admin.
          */}
          <Route
            path="/players"
            element={
              <RequireAuth>
                <PlayersPage />
              </RequireAuth>
            }
          />
          <Route
            path="/players/:childId"
            element={
              <RequireAuth>
                <PlayerCardPage />
              </RequireAuth>
            }
          />

          {/*
            One guarded shell, five tabs. Nested so the tab bar is rendered once
            rather than by each page, and so a parent landing anywhere under
            /app sees where they are.
          */}
          <Route
            path="/app"
            element={
              <RequireAuth parentOnly>
                <ParentArea />
              </RequireAuth>
            }
          >
            <Route index element={<DashboardPage />} />
            <Route path="children" element={<ChildrenPage />} />
            {/* Games have their own tab: every game of every child, upcoming
                and played. The schedule tab is practices. */}
            <Route path="schedule" element={<SchedulePage />} />
            <Route path="games" element={<EventsPage />} />
            {/* The old games link, kept so any bookmark or message already
                sent to a parent still lands somewhere sensible. */}
            <Route path="events" element={<Navigate to="/app/games" replace />} />
            <Route path="payments" element={<PaymentsPage />} />
            {/* Linked from the WhatsApp receipt notice. Guarded like everything
                else under /app, so an unauthenticated tap lands on login and
                comes back here afterwards. */}
            <Route path="receipt/:paymentId" element={<ReceiptPage />} />
            <Route path="forms" element={<FormsPage />} />
            <Route path="homework" element={<HomeworkPage />} />
            <Route path="fitness" element={<FitnessPage />} />
            <Route path="camps" element={<CampsPage />} />
          </Route>
          <Route
            path="/app/profile"
            element={
              <RequireAuth>
                <ProfilePage />
              </RequireAuth>
            }
          />

          {/* One family's receipts, child by child. */}
          <Route
            path="/admin/family/:parentId"
            element={
              <RequireAuth adminOnly>
                <AdminFamilyReceipts />
              </RequireAuth>
            }
          />

          {/* The club's copy of a receipt: the same page the family was sent. */}
          <Route
            path="/admin/receipt/:paymentId"
            element={
              <RequireAuth adminOnly>
                <ReceiptPage copy />
              </RequireAuth>
            }
          />

          <Route
            path="/admin/*"
            element={
              <RequireAuth adminOnly>
                <AdminPage />
              </RequireAuth>
            }
          />

          <Route
            path="/coach"
            element={
              <RequireAuth coachOnly>
                <CoachPage />
              </RequireAuth>
            }
          />

          <Route path="/accessibility" element={<AccessibilityStatementPage />} />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      )}
      </main>
    </>
  );
}
