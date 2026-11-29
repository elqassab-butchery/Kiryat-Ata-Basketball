import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { SiteSettings } from '../../api/types';
import { ErrorNote, Field, Loading } from '../../components/ui';

/**
 * Everything the club can reword without a developer. Values are stored as
 * JSON blobs keyed by section, so adding a field here needs no migration.
 */
export function AdminSettings() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<SiteSettings>({});
  const [error, setError] = useState<unknown>(null);

  const settings = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.get<SiteSettings>('/admin/settings') });

  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  const save = useMutation({
    mutationFn: () => api.put<SiteSettings>('/admin/settings', draft),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => setError(err),
  });

  // Writes one field inside one section without clobbering its siblings.
  const setField = (section: string, field: string, value: string) => {
    setDraft((current) => ({
      ...current,
      [section]: { ...((current[section] as Record<string, unknown>) ?? {}), [field]: value },
    }));
  };

  const get = (section: string, field: string): string => {
    const value = (draft[section] as Record<string, unknown> | undefined)?.[field];
    return typeof value === 'string' ? value : '';
  };

  if (settings.isLoading) return <Loading />;

  /// The Hebrew text, mirrored into the Arabic key the stored settings still carry.
  const setText = (section: string, field: string, value: string) => {
    setField(section, `${field}He`, value);
    setField(section, `${field}Ar`, value);
  };

  const bilingual = (section: string, field: string, labelKey: string) => (
    <Field label={t(labelKey)}>
      <input className="input" value={get(section, `${field}He`)} onChange={(e) => setText(section, field, e.target.value)} />
    </Field>
  );

  const bilingualArea = (section: string, field: string, labelKey: string) => (
    <Field label={t(labelKey)}>
      <textarea
        className="textarea"
        value={get(section, `${field}He`)}
        onChange={(e) => setText(section, field, e.target.value)}
      />
    </Field>
  );

  return (
    <div className="stack">
      {error ? <ErrorNote error={error} /> : null}

      <div className="row-between">
        <div>
          <h2>{t('admin.settings.title')}</h2>
          <p className="muted small" style={{ margin: 0 }}>
            {t('admin.settings.subtitle')}
          </p>
        </div>
        <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t('common.saving') : t('common.save')}
        </button>
      </div>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.settings.clubSection')}</span>
        </div>
        {bilingual('club', 'name', 'common.name')}
        {bilingual('club', 'tagline', 'admin.settings.clubSection')}
      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.settings.heroSection')}</span>
        </div>
        {bilingual('hero', 'title', 'admin.settings.heroSection')}
        {bilingualArea('hero', 'subtitle', 'admin.settings.heroSection')}
      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.settings.aboutSection')}</span>
        </div>
        {bilingualArea('about', 'body', 'admin.settings.aboutSection')}
      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.settings.contactSection')}</span>
        </div>

        <div className="grid grid-3" style={{ gap: 0, columnGap: 14 }}>
          <Field label={t('common.phone')}>
            <input
              className="input num"
              dir="ltr"
              value={get('contact', 'phone')}
              onChange={(e) => setField('contact', 'phone', e.target.value)}
            />
          </Field>

          <Field label={t('common.email')}>
            <input
              className="input"
              dir="ltr"
              value={get('contact', 'email')}
              onChange={(e) => setField('contact', 'email', e.target.value)}
            />
          </Field>

          <Field label="WhatsApp">
            <input
              className="input num"
              dir="ltr"
              value={get('contact', 'whatsapp')}
              onChange={(e) => setField('contact', 'whatsapp', e.target.value)}
            />
          </Field>
        </div>

        {bilingual('contact', 'address', 'common.location')}

        <Field label="Google Maps">
          <input
            className="input"
            dir="ltr"
            placeholder="https://maps.google.com/?q=…"
            value={get('contact', 'mapUrl')}
            onChange={(e) => setField('contact', 'mapUrl', e.target.value)}
          />
        </Field>

        <div className="grid grid-2" style={{ gap: 0, columnGap: 14 }}>
          <Field label="Facebook">
            <input
              className="input"
              dir="ltr"
              value={get('contact', 'facebook')}
              onChange={(e) => setField('contact', 'facebook', e.target.value)}
            />
          </Field>
          <Field label="Instagram">
            <input
              className="input"
              dir="ltr"
              value={get('contact', 'instagram')}
              onChange={(e) => setField('contact', 'instagram', e.target.value)}
            />
          </Field>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.settings.paymentSection')}</span>
        </div>

        {bilingual('payment_instructions', 'title', 'admin.settings.paymentSection')}
        {bilingualArea('payment_instructions', 'body', 'admin.settings.paymentSection')}

      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('forms.types.CLUB_TERMS')}</span>
        </div>
        {bilingualArea('terms', 'body', 'forms.types.CLUB_TERMS')}
      </section>

      <section className="card">
        <div className="card-head">
          <span className="card-title">{t('admin.settings.registrationSection')}</span>
        </div>
        {bilingualArea('registration', 'notice', 'admin.settings.registrationSection')}
      </section>

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </div>
  );
}
