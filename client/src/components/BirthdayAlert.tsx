import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { Birthday } from '../api/types';
import { useLocalized, initials } from '../hooks/useLocalized';

/**
 * "Someone has a birthday today" — the one alert on the page that is allowed
 * to look festive. Renders nothing at all when there is nobody to celebrate,
 * so it never sits around as dead space on an ordinary day.
 */
export function BirthdayAlert({ apiBase }: { apiBase: '/admin' | '/coach' }) {
  const { t } = useTranslation();
  const { pick, grade } = useLocalized();

  const birthdays = useQuery({
    queryKey: ['birthdays-today', apiBase],
    queryFn: () => api.get<Birthday[]>(`${apiBase}/birthdays/today`),
  });

  if (!birthdays.data || birthdays.data.length === 0) return null;

  return (
    <div
      className="card"
      style={{
        background: 'linear-gradient(135deg, var(--o-50), var(--g-50))',
        border: '1px solid var(--o-200)',
        marginBottom: 18,
      }}
    >
      <div className="row" style={{ gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: '1.6rem', lineHeight: 1 }}>🎂</span>
        <div>
          <div className="strong">{t('birthdays.title')}</div>
          <div className="small muted">{t('birthdays.subtitle', { count: birthdays.data.length })}</div>
        </div>
      </div>

      <div className="stack" style={{ gap: 8 }}>
        {birthdays.data.map((child) => (
          <div key={child.id} className="row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
            <div className="row" style={{ gap: 8 }}>
              <span className="avatar">{initials(child.firstName, child.lastName)}</span>
              <span className="small strong">
                {child.firstName} {child.lastName}
              </span>
              <span className="small muted">
                {t('birthdays.turning', { age: child.turningAge })} · {grade(child.grade)}
              </span>
            </div>
            {child.groups.length > 0 ? (
              <div className="row" style={{ gap: 4 }}>
                {child.groups.map((g) => (
                  <span key={g.id} className="badge" style={{ background: `${g.color}22`, color: g.color, borderColor: `${g.color}55` }}>
                    {pick(g, 'name')}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
