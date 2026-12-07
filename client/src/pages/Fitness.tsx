import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { FitnessEntry } from '../api/types';
import { Page } from '../components/Layout';
import { FitnessProgress } from '../components/FitnessProgress';
import { Empty, ErrorNote, Loading } from '../components/ui';

/**
 * The parent area's measurements tab: each of the family's children, their
 * latest results, and how every metric moved over the club's testing rounds.
 * Only the family's own children — the server scopes it to them.
 */
export function FitnessPage() {
  const { t } = useTranslation();
  const [childId, setChildId] = useState<string | null>(null);

  const fitness = useQuery({ queryKey: ['fitness'], queryFn: () => api.get<FitnessEntry[]>('/fitness') });
  const entries = fitness.data ?? [];
  const shown = entries.find((e) => e.child.id === childId) ?? entries[0];

  return (
    <Page title={t('fitness.title')} subtitle={t('fitness.subtitle')}>
      {fitness.isLoading ? (
        <Loading />
      ) : fitness.isError ? (
        <ErrorNote error={fitness.error} />
      ) : entries.length === 0 ? (
        <div className="card">
          <Empty icon="📈" title={t('fitness.noChildren')} />
        </div>
      ) : (
        <div className="stack">
          {entries.length > 1 ? (
            <div className="child-switch" role="tablist" aria-label={t('fitness.chooseChild')}>
              {entries.map((e) => (
                <button
                  key={e.child.id}
                  type="button"
                  role="tab"
                  aria-selected={shown?.child.id === e.child.id}
                  className={`child-chip${shown?.child.id === e.child.id ? ' active' : ''}`}
                  onClick={() => setChildId(e.child.id)}
                >
                  {e.child.firstName}
                </button>
              ))}
            </div>
          ) : null}
          {shown ? <FitnessProgress entry={shown} /> : null}
        </div>
      )}
    </Page>
  );
}

/// The player's own measurements, for their page's tab.
export function PlayerFitness() {
  const fitness = useQuery({ queryKey: ['player-fitness'], queryFn: () => api.get<FitnessEntry | null>('/player/fitness') });
  if (fitness.isLoading) return <Loading />;
  if (fitness.isError) return <ErrorNote error={fitness.error} />;
  if (!fitness.data) return null;
  return <FitnessProgress entry={fitness.data} showName={false} />;
}
