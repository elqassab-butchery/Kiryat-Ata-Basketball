import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { Page } from '../components/Layout';
import { Alert } from '../components/ui';

/**
 * Where a family waits while the club decides.
 *
 * They hold a real session — they proved they own the phone — so sending
 * them to the login page would be a lie, and sending them to a personal area
 * would show them an empty shell of a club they have not joined. This says
 * the one true thing and offers the one useful action, which is to talk to
 * somebody.
 *
 * It refreshes the session when reopened rather than polling: approval is a
 * human decision taken over hours, and a tab left open on a phone should not
 * spend the evening waking a free-tier server.
 */
export function PendingPage() {
  const { t } = useTranslation();
  const { user, approval, refreshUser } = useAuth();

  const declined = approval === 'DECLINED';

  return (
    <Page title={t(declined ? 'pending.declinedTitle' : 'pending.title')}>
      <div className="card stack" style={{ gap: 14, textAlign: 'center', padding: 28 }}>
        <div style={{ fontSize: 46, lineHeight: 1 }} aria-hidden>
          {declined ? '✉️' : '⏳'}
        </div>

        <h2 style={{ margin: 0 }}>
          {t(declined ? 'pending.declinedHeading' : 'pending.heading', { name: user?.fullName ?? '' })}
        </h2>

        <p className="muted" style={{ margin: 0 }}>
          {t(declined ? 'pending.declinedBody' : 'pending.body')}
        </p>

        {declined ? null : (
          <Alert kind="info">{t('pending.whatNext')}</Alert>
        )}

        <div className="row" style={{ justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void refreshUser()}>
            {t('pending.check')}
          </button>
          <a className="btn btn-ghost btn-sm" href="/contact">
            {t('nav.contact')}
          </a>
        </div>
      </div>
    </Page>
  );
}
