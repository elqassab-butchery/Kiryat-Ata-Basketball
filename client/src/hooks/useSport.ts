import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, sportStore } from '../api/client';
import type { Sport } from '../api/types';
import { useLocalized } from './useLocalized';

interface SportsResponse {
  sports: Sport[];
  /// What the server resolved this request to — the fallback when the
  /// browser has not chosen a sport yet.
  current: string | null;
}

/// The club's sports (ענפים). Public, and the same for every sport.
export function useSports() {
  return useQuery({
    queryKey: ['sports'],
    queryFn: () => api.get<SportsResponse>('/catalog/sports'),
    staleTime: 10 * 60_000,
  });
}

/**
 * The sport the app is working in, and a way to switch it.
 *
 * The choice lives in the API client (sent as X-Sport on every request); this
 * hook only lets React follow it. Switching resets every cached query — see
 * main.tsx.
 */
export function useSport() {
  const stored = useSyncExternalStore(sportStore.subscribe, sportStore.get, () => null);
  const { data } = useSports();
  const sports = data?.sports ?? [];
  const sportId = stored ?? data?.current ?? sports[0]?.id ?? null;
  const sport = sports.find((s) => s.id === sportId) ?? null;
  const { pick } = useLocalized();

  return {
    sports,
    sportId,
    sport,
    /// Whether the browser has made a choice at all (the login screen asks first).
    chosen: Boolean(stored),
    sportName: (s: Sport | null = sport) => pick(s, 'name'),
    setSport: (id: string) => sportStore.set(id),
  };
}
