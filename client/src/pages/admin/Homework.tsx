import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import type { Group } from '../../api/types';
import { HomeworkManager } from '../../components/HomeworkManager';
import { Loading } from '../../components/ui';

/// Homework for every team this season. The list and form live in
/// HomeworkManager, which the coach area shares.
export function AdminHomework() {
  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });

  if (groups.isLoading) return <Loading />;

  // This season's active teams — homework for last season's teams would be
  // seen by nobody.
  const teams = (groups.data ?? []).filter((g) => g.isActive && (g.season?.isActive ?? true));

  return <HomeworkManager apiBase="/admin" teams={teams} />;
}
