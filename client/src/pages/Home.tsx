import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { CatalogResponse, Announcement, SiteSettings } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useLocalized, contrastText } from '../hooks/useLocalized';
import { Badge, Loading } from '../components/ui';
import { Footer } from '../components/Layout';
import { useSport } from '../hooks/useSport';

export function HomePage() {
  const { t } = useTranslation();
  const { sport, sportName } = useSport();
  const { locale, pick, money, slotLabel, grade } = useLocalized();
  const { user } = useAuth();

  const catalog = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.get<CatalogResponse>('/catalog'),
  });

  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: () => api.get<SiteSettings>('/catalog/settings'),
  });

  const announcements = useQuery({
    queryKey: ['public-announcements'],
    queryFn: () => api.get<Announcement[]>('/catalog/announcements'),
  });

  const suffix = locale === 'he' ? 'He' : 'Ar';
  const club = settings.data?.club;
  const contact = settings.data?.contact;
  const hero = settings.data?.hero;
  const about = settings.data?.about;

  const groups = catalog.data?.groups ?? [];
  const plans = catalog.data?.pricePlans ?? [];
  const plan = plans[0];
  const registrationOpen = catalog.data?.season?.registrationOpen ?? false;

  const headline = hero?.[`title${suffix}` as 'titleAr'] || t('common.appName');
  // Colour the final word of the headline so the crest orange lands in the type.
  const words = headline.trim().split(' ');
  const lead = words.slice(0, -1).join(' ');
  const last = words[words.length - 1];

  return (
    <>
      <section className="hero">
        <div className="container hero-inner">
          <div className="hero-text">
            <span className="hero-eyebrow">
              {sport?.icon ?? '🏅'} {sport ? sportName(sport) : t('common.appShort')}
              {catalog.data?.season ? ` · ${pick(catalog.data.season, 'name')}` : ''}
            </span>

            <h1>
              {lead} <span className="accent">{last}</span>
            </h1>

            <p>{hero?.[`subtitle${suffix}` as 'subtitleAr'] || club?.[`tagline${suffix}` as 'taglineAr']}</p>

            <div className="hero-cta">
              {user ? (
                <Link to="/app" className="btn btn-primary">
                  {t('home.myAreaCta')}
                </Link>
              ) : (
                <Link to={registrationOpen ? '/signup' : '/login'} className="btn btn-primary">
                  {registrationOpen ? t('home.joinCta') : t('nav.login')}
                </Link>
              )}
              <a href="#groups" className="btn btn-outline-light">
                {t('home.groupsTitle')}
              </a>
            </div>


          </div>
        </div>
      </section>

      <div className="container">
        {announcements.data && announcements.data.length > 0 ? (
          <section className="section">
            <div className="section-head">
              <h2>{t('home.announcementsTitle')}</h2>
            </div>
            <div className="grid grid-2">
              {announcements.data.slice(0, 4).map((item) => (
                <article key={item.id} className={`note-card${item.isPinned ? ' pinned' : ''}`}>
                  <div className="row" style={{ marginBottom: 6, gap: 8 }}>
                    {item.isPinned ? <Badge tone="orange">★</Badge> : null}
                    <h3>{pick(item, 'title')}</h3>
                  </div>
                  <p className="muted" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>
                    {pick(item, 'body')}
                  </p>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <section className="section" id="groups">
          <div className="section-head">
            <h2>{t('home.groupsTitle')}</h2>
            <p>{t('home.groupsSubtitle')}</p>
          </div>

          {catalog.isLoading ? (
            <Loading />
          ) : (
            <div className="grid grid-3">
              {groups.map((group) => {
                const ink = contrastText(group.color);
                const full = (group.spotsLeft ?? 0) === 0;

                return (
                  <article key={group.id} className="group-card">
                    <div className="group-head" style={{ background: group.color, color: ink }}>
                      <h3>{pick(group, 'name')}</h3>
                      <span className="group-gender">{t(`groupGender.${group.gender}`)}</span>
                    </div>

                    <div className="group-body">
                      <div className="row" style={{ gap: 5 }}>
                        {group.grades.map((g) => (
                          <Badge key={g}>{grade(g)}</Badge>
                        ))}
                      </div>

                      {pick(group, 'description') ? (
                        <p className="muted small" style={{ margin: 0 }}>
                          {pick(group, 'description')}
                        </p>
                      ) : null}

                      <div className="stack" style={{ gap: 5 }}>
                        {group.practices?.map((slot) => (
                          <div key={slot.id} className="schedule-line">
                            <span aria-hidden="true">🕐</span>
                            <span className="num">{slotLabel(slot)}</span>
                          </div>
                        ))}
                        {group.practices?.[0] ? (
                          <div className="schedule-line">
                            <span aria-hidden="true">📍</span>
                            <span>{pick(group.practices[0], 'location')}</span>
                          </div>
                        ) : null}
                      </div>

                      <div className="group-foot">
                        {full ? (
                          <Badge tone="danger">{t('home.full')}</Badge>
                        ) : (
                          <Badge tone="green">{t('home.spotsLeft', { count: group.spotsLeft ?? 0 })}</Badge>
                        )}
                        {group.coachName ? <span className="small muted">{group.coachName}</span> : null}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {plans.length > 0 ? (
          <section className="section">
            <div className="section-head">
              <h2>{t('home.pricingTitle')}</h2>
              <p>{t('home.pricingSubtitle')}</p>
            </div>

            {/* One card per programme — the club runs a school track and a
                league track at different prices. */}
            <div className="grid grid-2">
              {plans.map((item, index) => {
                const perInstallment =
                  item.installmentCount > 0
                    ? Math.round(((item.annualAmount + item.installmentSurcharge) / item.installmentCount) * 100) / 100
                    : 0;

                return (
                  <div key={item.id} className={`price-card${index === 0 ? ' featured' : ''}`}>
                    {index === 0 ? <span className="price-card__tag">★</span> : null}

                    <div className="card-title" style={{ marginBottom: 10 }}>
                      {pick(item, 'name')}
                    </div>

                    <div className="price-card__amount num">{money(item.annualAmount, item.currency)}</div>
                    <div className="price-card__period">{t('common.perYear')}</div>

                    <ul className="price-card__list">
                      {item.siblingDiscountAmount > 0 ? (
                        <li>
                          {t('enroll.siblingDiscountFlat')}:{' '}
                          <strong>{money(item.annualAmount - item.siblingDiscountAmount, item.currency)}</strong>
                        </li>
                      ) : item.siblingDiscountPercent > 0 ? (
                        <li>{t('enroll.siblingDiscount', { percent: item.siblingDiscountPercent })}</li>
                      ) : null}

                      {item.allowInstallments ? (
                        <li>
                          {t('enroll.planInstallments')}: {item.installmentCount} ×{' '}
                          <strong>{money(perInstallment, item.currency)}</strong>
                        </li>
                      ) : (
                        <li>{t('enroll.planFullHint')}</li>
                      )}

                      {item.registrationFee > 0 ? (
                        <li>
                          {t('enroll.registrationFee')}: {money(item.registrationFee, item.currency)}
                        </li>
                      ) : null}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {about?.[`body${suffix}` as 'bodyAr'] ? (
          <section className="section">
            <div className="section-head">
              <h2>{t('home.aboutTitle')}</h2>
            </div>
            <div className="card">
              <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{about[`body${suffix}` as 'bodyAr']}</p>
            </div>
          </section>
        ) : null}

      </div>

      <Footer
        clubName={club?.[`name${suffix}` as 'nameAr']}
        phone={contact?.phone}
        email={contact?.email}
        whatsapp={contact?.whatsapp}
        instagram={contact?.instagram}
        facebook={contact?.facebook}
        mapUrl={contact?.mapUrl}
        address={contact?.[`address${suffix}` as 'addressAr']}
      />
    </>
  );
}
