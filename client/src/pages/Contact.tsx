import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { SiteSettings } from '../api/types';
import { useLocalized } from '../hooks/useLocalized';
import { Footer } from '../components/Layout';
import { Loading } from '../components/ui';
import { SocialIcon, mapHref, profileHref, whatsappHref } from '../components/SocialLinks';

/**
 * צרו קשר — every way to reach the club, from the admin-editable contact
 * settings. Public: a prospective family has to be able to find a phone number
 * without an account.
 *
 * Built as a row of large tap targets rather than a list of labels: on a phone
 * the point of this page is to start a WhatsApp message or a call in one touch,
 * so each channel is its own card that is the link.
 */
export function ContactPage() {
  const { t } = useTranslation();
  const { pick } = useLocalized();

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<SiteSettings>('/catalog/settings'),
  });

  if (settings.isLoading) return <Loading />;

  const club = settings.data?.club;
  const contact = settings.data?.contact;
  const address = pick(contact ?? null, 'address');

  const whatsapp = whatsappHref(contact?.whatsapp);
  const instagram = profileHref(contact?.instagram, 'instagram.com');
  const facebook = profileHref(contact?.facebook, 'facebook.com');
  const map = mapHref(contact?.mapUrl);

  /// Dial-ready and readable: 050-760-7277.
  const prettyPhone = (contact?.phone ?? '').replace(/\D/g, '').replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3');

  return (
    <div className="page-fill">
      <section className="contact-hero">
        <div className="container">
          <h1>{t('contact.title')}</h1>
          <p>{t('contact.subtitle')}</p>
        </div>
      </section>

      <div className="page" style={{ paddingTop: 0 }}>
        <div className="container">
          {/* Each channel is one big target — the whole card is the link. */}
          <div className="contact-channels">
            {whatsapp ? (
              <a className="contact-channel whatsapp" href={whatsapp} target="_blank" rel="noopener noreferrer">
                <span className="contact-channel-icon">
                  <SocialIcon network="whatsapp" size={26} />
                </span>
                <span className="contact-channel-body">
                  <span className="contact-channel-label">{t('contact.whatsappCta')}</span>
                  <span className="contact-channel-value" dir="ltr">{prettyPhone}</span>
                </span>
                <span className="contact-channel-go" aria-hidden>
                  ←
                </span>
              </a>
            ) : null}



            {instagram ? (
              <a className="contact-channel instagram" href={instagram} target="_blank" rel="noopener noreferrer">
                <span className="contact-channel-icon">
                  <SocialIcon network="instagram" size={24} />
                </span>
                <span className="contact-channel-body">
                  <span className="contact-channel-label">Instagram</span>
                  <span className="contact-channel-value" dir="ltr">{instagramHandle(instagram)}</span>
                </span>
                <span className="contact-channel-go" aria-hidden>
                  ←
                </span>
              </a>
            ) : null}


            {facebook ? (
              <a className="contact-channel facebook" href={facebook} target="_blank" rel="noopener noreferrer">
                <span className="contact-channel-icon">
                  <SocialIcon network="facebook" size={24} />
                </span>
                <span className="contact-channel-body">
                  <span className="contact-channel-label">Facebook</span>
                  <span className="contact-channel-value">{t('contact.visitPage')}</span>
                </span>
                <span className="contact-channel-go" aria-hidden>
                  ←
                </span>
              </a>
            ) : null}

            {contact?.email ? (
              <a className="contact-channel email" href={`mailto:${contact.email}`}>
                <span className="contact-channel-icon" aria-hidden>
                  ✉️
                </span>
                <span className="contact-channel-body">
                  <span className="contact-channel-label">{t('common.email')}</span>
                  <span className="contact-channel-value" dir="ltr">{contact.email}</span>
                </span>
                <span className="contact-channel-go" aria-hidden>
                  ←
                </span>
              </a>
            ) : null}

            {/* Where practices happen: opens the gym in the phone's maps app. */}
            {map ? (
              <a className="contact-channel location" href={map} target="_blank" rel="noopener noreferrer">
                <span className="contact-channel-icon" aria-hidden>
                  📍
                </span>
                <span className="contact-channel-body">
                  <span className="contact-channel-label">{t('contact.gymLocation')}</span>
                  <span className="contact-channel-value">{address || t('contact.openMap')}</span>
                </span>
                <span className="contact-channel-go" aria-hidden>
                  ←
                </span>
              </a>
            ) : null}
          </div>
        </div>
      </div>

      <Footer
        clubName={pick(club ?? null, 'name')}
        phone={contact?.phone}
        email={contact?.email}
        whatsapp={contact?.whatsapp}
        instagram={contact?.instagram}
        facebook={contact?.facebook}
        mapUrl={contact?.mapUrl}
        address={address}
      />
    </div>
  );
}

/// "@handle" from an Instagram profile URL, or the URL itself if it is not one.
function instagramHandle(url: string): string {
  const match = /instagram\.com\/([^/?#]+)/i.exec(url);
  return match ? `@${match[1]}` : url;
}
