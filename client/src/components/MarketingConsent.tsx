import { useTranslation } from 'react-i18next';
import { Badge } from './ui';

/// What a family agreed to, for the admin: one badge per channel.
export function MarketingBadges({ whatsapp, email }: { whatsapp?: boolean; email?: boolean }) {
  const { t } = useTranslation();
  const one = (label: string, yes?: boolean) => (
    <Badge tone={yes ? 'green' : 'neutral'}>
      {yes ? '✓' : '✗'} {label}
    </Badge>
  );
  return (
    <span className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }} title={t('marketing.title')}>
      <span className="small muted">📣 {t('marketing.column')}:</span>
      {one(t('marketing.short.whatsapp'), whatsapp)}
      {one(t('marketing.short.email'), email)}
    </span>
  );
}

/**
 * The two direct-marketing consents (דיוור ישיר) — WhatsApp and email —
 * asked at sign-up and changeable from the profile.
 *
 * Separate boxes, unticked by default: the law asks for an explicit, active
 * "yes" per channel. Service messages (login codes, schedule changes,
 * receipts) are not marketing and are sent either way.
 */
export function MarketingConsent({
  whatsapp,
  email,
  onWhatsapp,
  onEmail,
}: {
  whatsapp: boolean;
  email: boolean;
  onWhatsapp: (value: boolean) => void;
  onEmail: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="card card-tight" style={{ margin: '12px 0', border: '1px solid var(--line, #e5e7eb)' }}>
      <legend className="strong small" style={{ padding: '0 6px' }}>
        📣 {t('marketing.title')}
      </legend>
      <label className="checkbox-row" style={{ marginBottom: 6 }}>
        <input type="checkbox" checked={whatsapp} onChange={(e) => onWhatsapp(e.target.checked)} />
        <span>{t('marketing.whatsapp')}</span>
      </label>
      <label className="checkbox-row">
        <input type="checkbox" checked={email} onChange={(e) => onEmail(e.target.checked)} />
        <span>{t('marketing.email')}</span>
      </label>
      <p className="small muted" style={{ margin: '6px 0 0' }}>
        {t('marketing.hint')}
      </p>
    </fieldset>
  );
}
