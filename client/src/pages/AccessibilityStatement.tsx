import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { SiteSettings } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Page, Footer } from '../components/Layout';

/**
 * הצהרת נגישות.
 *
 * A legal declaration, so it only claims what the site actually does — the
 * accessibility menu, keyboard navigation, the skip link and the `main`
 * landmark are all really there, and the caveat names the parts that genuinely
 * are not under the club's control (uploaded photos and clips).
 *
 * Accessibility enquiries go to the accessibility coordinator's own mailbox
 * rather than to the club's general contact details, so a request for help is
 * read by the person who can actually fix the site.
 */

/// The accessibility coordinator's mailbox. Deliberately written in rather than
/// pulled from the site settings — the club's public number and address change
/// with the club, this address belongs to whoever maintains the site.
const ACCESSIBILITY_EMAIL = 'abuahmadazmi1@gmail.com';

/// The day this text last changed. Bump it whenever the statement is edited —
/// the regulation expects a visible review date, not a live clock.
const LAST_UPDATED = '06.09.2026';

export function AccessibilityStatementPage() {
  const { t } = useTranslation();
  const { pick } = useLocalized();

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<SiteSettings>('/catalog/settings'),
  });

  const club = settings.data?.club;
  const contact = settings.data?.contact;

  const standards = t('accessibilityStatement.standards', { returnObjects: true }) as string[];
  const done = t('accessibilityStatement.done', { returnObjects: true }) as string[];

  return (
    <div className="page-fill">
      <Page title={t('accessibilityStatement.title')} subtitle={t('accessibilityStatement.updated', { date: LAST_UPDATED })}>
        <article className="card legal">
          <p>{t('accessibilityStatement.intro')}</p>

          <h2>{t('accessibilityStatement.standardsTitle')}</h2>
          <ul>
            {standards.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>

          <h2>{t('accessibilityStatement.doneTitle')}</h2>
          <ul>
            {done.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>

          <h2>{t('accessibilityStatement.limitsTitle')}</h2>
          <p>{t('accessibilityStatement.limits')}</p>

          <h2>{t('accessibilityStatement.contactTitle')}</h2>
          <p>{t('accessibilityStatement.contactIntro')}</p>

          <ul className="legal-contact">
            <li>
              <span className="muted">{t('accessibilityStatement.contactEmail')}: </span>
              <a href={`mailto:${ACCESSIBILITY_EMAIL}`} dir="ltr">
                {ACCESSIBILITY_EMAIL}
              </a>
            </li>
          </ul>
        </article>
      </Page>

      <Footer
        clubName={pick(club ?? null, 'name')}
        phone={contact?.phone}
        email={contact?.email}
        whatsapp={contact?.whatsapp}
        instagram={contact?.instagram}
        facebook={contact?.facebook}
        mapUrl={contact?.mapUrl}
        address={pick(contact ?? null, 'address')}
      />
    </div>
  );
}
