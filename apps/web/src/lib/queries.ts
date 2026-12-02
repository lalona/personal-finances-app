/**
 * TanStack Query hooks around the repositories. All data is local, so after any write the
 * whole cache is invalidated: every screen re-reads what it shows from the database.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getAccounts,
  getHousehold,
  getPlanningRates,
  getPlanOverview,
  listIncomeSources,
  listLocations,
  listSubsections,
} from '@/db/repo';

export const useHousehold = () =>
  useQuery({ queryKey: ['household'], queryFn: async () => (await getHousehold()) ?? null });
export const usePlan = () => useQuery({ queryKey: ['plan'], queryFn: () => getPlanOverview() });
export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: getAccounts });
export const useLocations = () => useQuery({ queryKey: ['locations'], queryFn: listLocations });
export const useIncomeSources = () => useQuery({ queryKey: ['income-sources'], queryFn: () => listIncomeSources() });
export const useSubsections = () => useQuery({ queryKey: ['subsections'], queryFn: () => listSubsections() });
export const usePlanningRates = () => useQuery({ queryKey: ['planning-rates'], queryFn: () => getPlanningRates() });

/**
 * A write: runs `fn`, then refreshes every query. `onSaved` runs once the refreshed data is in,
 * so it can navigate to a screen that depends on what was just written.
 */
export function useSave<TInput, TResult>(
  fn: (input: TInput) => Promise<TResult>,
  options: { onSaved?: (result: TResult, input: TInput) => void } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, input) => {
      await queryClient.invalidateQueries();
      options.onSaved?.(result, input);
    },
  });
}
