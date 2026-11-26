import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { useToast } from '../components/ui';
import { errorMessage } from './api';
import type { Overview } from './types';

type Params = Record<string, string | number | undefined>;

const qs = (p?: Params) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p ?? {})) if (v !== undefined && v !== '') s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : '';
};

export function useList<T>(resource: string, params?: Params, enabled = true) {
  return useQuery({
    queryKey: [resource, params ?? {}],
    enabled,
    queryFn: async () => (await api.get<T[]>(`/${resource}${qs({ limit: 100, ...params })}`)).data,
  });
}

export function useOne<T>(path: string, enabled = true) {
  return useQuery({ queryKey: ['one', path], enabled, queryFn: async () => (await api.get<T>(path)).data });
}

export const useOverview = () =>
  useQuery({ queryKey: ['analytics', 'overview'], queryFn: async () => (await api.get<Overview>('/analytics/overview')).data });

/** Mutation helper: toasts errors and refreshes everything that may depend on the change. */
export function useAction<TIn, TOut = unknown>(fn: (input: TIn) => Promise<TOut>, opts?: { success?: string; onSuccess?: (out: TOut) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      qc.invalidateQueries();
      if (opts?.success) toast(opts.success, 'success');
      opts?.onSuccess?.(out);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
}
