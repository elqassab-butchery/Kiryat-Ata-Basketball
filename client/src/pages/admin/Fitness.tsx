import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import type { Group } from '../../api/types';
import { FitnessManager } from '../../components/FitnessManager';
import { Loading } from '../../components/ui';

/// Physical measurements for every team this season. The screen itself is
/// FitnessManager, which the coach area shares.
export function AdminFitness() {
  const groups = useQuery({ queryKey: ['admin-groups'], queryFn: () => api.get<Group[]>('/admin/groups') });
  if (groups.isLoading) return <Loading />;
  const teams = (groups.data ?? []).filter((g) => g.isActive && (g.season?.isActive ?? true));
  return <FitnessManager apiBase="/admin" teams={teams} />;
}
