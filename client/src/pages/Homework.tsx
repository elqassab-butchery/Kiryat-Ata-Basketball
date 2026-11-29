import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import type { FamilyHomework } from '../api/types';
import { Page } from '../components/Layout';
import { HomeworkList } from '../components/HomeworkList';
import { ErrorNote, Loading } from '../components/ui';

/// The parent area's homework tab: what the children's teams were given, and a
/// tick per child.
export function HomeworkPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const homework = useQuery({
    queryKey: ['homework'],
    queryFn: () => api.get<FamilyHomework[]>('/homework'),
  });

  const toggle = useMutation({
    // The tick itself is the confirmation.
    meta: { silent: true },
    mutationFn: (vars: { homeworkId: string; childId: string; done: boolean }) =>
      api.put(`/homework/${vars.homeworkId}/done`, { childId: vars.childId, done: vars.done }),
    onMutate: (vars) => setBusy(`${vars.homeworkId}:${vars.childId}`),
    onSettled: () => {
      setBusy(null);
      void queryClient.invalidateQueries({ queryKey: ['homework'] });
    },
  });

  return (
    <Page title={t('homework.title')} subtitle={t('homework.subtitle')}>
      {toggle.error ? <ErrorNote error={toggle.error} /> : null}
      {homework.isLoading ? (
        <Loading />
      ) : homework.isError ? (
        <ErrorNote error={homework.error} />
      ) : (
        <HomeworkList
          items={homework.data ?? []}
          busy={busy}
          onToggle={(item, child, done) => toggle.mutate({ homeworkId: item.id, childId: child.id, done })}
        />
      )}
    </Page>
  );
}
