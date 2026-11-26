import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { useToast } from '../components/ui';
import type { Overview, PlanItem, Profile } from './types';

export interface DashboardData {
  overview: Overview;
  profile: Profile;
  today_items: PlanItem[];
  setup: Record<'courses' | 'topics' | 'components' | 'tasks' | 'availability' | 'plans' | 'sessions', boolean>;
}

const PREFIX = 'sp-dash-cache:';
const MAX_AGE_MS = 24 * 3600_000;

function readCache(uid?: string): { t: number; d: DashboardData } | undefined {
  if (!uid) return undefined;
  try {
    const v = JSON.parse(localStorage.getItem(PREFIX + uid) ?? 'null');
    return v && Date.now() - v.t < MAX_AGE_MS ? v : undefined;
  } catch { return undefined; }
}

/**
 * One request for the whole dashboard. The last result is kept in the browser, so the page paints instantly
 * from that snapshot while fresh data loads in the background.
 */
export function useDashboard() {
  const { user } = useAuth();
  const uid = user?.id;
  const cached = useMemo(() => readCache(uid), [uid]);
  return useQuery({
    queryKey: ['dashboard', uid],
    enabled: Boolean(uid),
    staleTime: 15_000,
    initialData: cached?.d,
    initialDataUpdatedAt: cached?.t,
    queryFn: async () => {
      const d = (await api.get<DashboardData>('/dashboard')).data;
      try { localStorage.setItem(PREFIX + uid, JSON.stringify({ t: Date.now(), d })); } catch { /* storage full or blocked */ }
      return d;
    },
  });
}

/** Ticks a plan item on the dashboard instantly and rolls back if the server refuses. */
export function useToggleItem() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const key = ['dashboard', user?.id];
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: PlanItem['status'] }) => api.patch(`/plan-items/${id}`, { status }),
    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<DashboardData>(key);
      if (prev) qc.setQueryData<DashboardData>(key, { ...prev, today_items: prev.today_items.map((i) => (i.id === id ? { ...i, status } : i)) });
      return { prev };
    },
    onError: (e, _v, ctx) => { if (ctx?.prev) qc.setQueryData(key, ctx.prev); toast(errorMessage(e), 'error'); },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}
