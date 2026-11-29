import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { User } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { Page } from '../components/Layout';
import { ErrorNote, Field, Loading } from '../components/ui';
import { MarketingConsent } from '../components/MarketingConsent';

export function ProfilePage() {
  const { t } = useTranslation();
  const { refreshUser, signOut } = useAuth();

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [marketingWhatsapp, setMarketingWhatsapp] = useState(false);
  const [marketingEmail, setMarketingEmail] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const profile = useQuery({ queryKey: ['me'], queryFn: () => api.get<User>('/me') });

  useEffect(() => {
    if (profile.data) {
      setFullName(profile.data.fullName);
      setEmail(profile.data.email ?? '');
      setMarketingWhatsapp(Boolean(profile.data.marketingWhatsapp));
      setMarketingEmail(Boolean(profile.data.marketingEmail));
    }
  }, [profile.data]);

  const save = useMutation({
    meta: { successMessage: t('common.saved') },
    mutationFn: () => api.patch<User>('/me', { fullName, email: email.trim(), marketingWhatsapp, marketingEmail }),
    onSuccess: async () => {
      setError(null);
      await refreshUser();
    },
    onError: (err) => setError(err),
  });

  const logoutAll = useMutation({
    // No confirmation: this ends with the login page, which says it louder.
    meta: { silent: true },
    mutationFn: () => api.post('/me/logout-all', {}),
    onSuccess: () => void signOut(),
  });

  if (profile.isLoading) return <Loading />;

  return (
    <Page title={t('profile.title')} subtitle={t('profile.subtitle')}>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 18 }}>
        <div className="stack">
          <div className="card">
            <div className="card-head">
              <span className="card-title">{t('profile.personalInfo')}</span>
            </div>

            {error ? <ErrorNote error={error} /> : null}

            <div style={{ marginTop: 12 }}>
              <Field label={t('common.name')}>
                <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              </Field>

              <Field label={t('common.phone')} hint={t('profile.phoneReadonly')}>
                <input className="input num" dir="ltr" value={profile.data?.phone ?? ''} readOnly disabled />
              </Field>

              <Field label={t('common.email')} hint={t('profile.emailHint')}>
                <input
                  className="input"
                  type="email"
                  multiple
                  dir="ltr"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>

              <MarketingConsent
                whatsapp={marketingWhatsapp}
                email={marketingEmail}
                onWhatsapp={setMarketingWhatsapp}
                onEmail={setMarketingEmail}
              />

              <button
                type="button"
                className="btn btn-primary"
                disabled={save.isPending || fullName.trim().length < 2}
                onClick={() => save.mutate()}
              >
                {save.isPending ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <span className="card-title">{t('profile.logoutAll')}</span>
            </div>
            <p className="muted small">{t('profile.logoutAllHint')}</p>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ color: 'var(--danger)' }}
              disabled={logoutAll.isPending}
              onClick={() => logoutAll.mutate()}
            >
              {t('profile.logoutAll')}
            </button>
          </div>
        </div>

        {/*
          The message history used to sit here — every message the club had
          sent this family, with delivery badges.

          It was the club's own operational record wearing a parent's clothes:
          a parent already has these messages in their inbox, where they arrived,
          and "SENT / FAILED" says nothing to them while quietly exposing how
          the club's plumbing works. The admin message log keeps all of it.
        */}
      </div>
    </Page>
  );
}
