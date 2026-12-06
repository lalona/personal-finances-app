/**
 * TanStack Query hooks around the repositories. All data is local, so after any write the
 * whole cache is invalidated: every screen re-reads what it shows from the database.
 */
import { addDays, routePattern, today } from '@sfa/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getAccounts,
  getAllocationSetup,
  getCardTopUps,
  getEntryDetail,
  getHistory,
  getHousehold,
  getLastCountDate,
  getLatestInflow,
  getLoanBalances,
  getLoanDetails,
  getMainAccounts,
  getMonthReview,
  getOpenGaps,
  getPayables,
  getPendingMoves,
  getPlacementState,
  getPlanningRates,
  getPlanOverview,
  getPoolMains,
  getSpendingItems,
  getSpendingPeriod,
  listIncomeSources,
  listLocations,
  listSpendingCategories,
  listSubsections,
} from '@/db/repo';
import { record } from '@/lib/diagnostics';

export const useHousehold = () =>
  useQuery({ queryKey: ['household'], queryFn: async () => (await getHousehold()) ?? null });
export const usePlan = () => useQuery({ queryKey: ['plan'], queryFn: () => getPlanOverview() });
export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: getAccounts });
export const useLocations = () => useQuery({ queryKey: ['locations'], queryFn: listLocations });
export const useIncomeSources = () => useQuery({ queryKey: ['income-sources'], queryFn: () => listIncomeSources() });
export const useSubsections = () => useQuery({ queryKey: ['subsections'], queryFn: () => listSubsections() });
export const usePlanningRates = () => useQuery({ queryKey: ['planning-rates'], queryFn: () => getPlanningRates() });

export const usePayables = () => useQuery({ queryKey: ['payables'], queryFn: getPayables });
export const useLastCount = () => useQuery({ queryKey: ['last-count'], queryFn: getLastCountDate });
export const usePendingMoves = () => useQuery({ queryKey: ['pending-moves'], queryFn: () => getPendingMoves() });
export const usePlacement = (currency?: string) =>
  useQuery({ queryKey: ['placement', currency ?? null], queryFn: () => getPlacementState({ currency }) });
export const useMainAccounts = () => useQuery({ queryKey: ['main-accounts'], queryFn: getMainAccounts });
export const usePoolMains = () => useQuery({ queryKey: ['pool-mains'], queryFn: getPoolMains });
export const useOpenGaps = () => useQuery({ queryKey: ['open-gaps'], queryFn: getOpenGaps });
export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: listSpendingCategories });
export const useLoans = () => useQuery({ queryKey: ['loans'], queryFn: () => getLoanBalances() });
export const useLoanDetails = () => useQuery({ queryKey: ['loan-details'], queryFn: () => getLoanDetails() });
export const useHistory = (showCorrections: boolean) =>
  useQuery({ queryKey: ['history', showCorrections], queryFn: () => getHistory({ showCorrections }) });
export const useEntryDetail = (id: string) =>
  useQuery({ queryKey: ['entry-detail', id], queryFn: () => getEntryDetail(id) });
export const useMonthReview = (month: string) =>
  useQuery({ queryKey: ['review', month], queryFn: () => getMonthReview(month) });
export const useLatestInflow = (currency: string) =>
  useQuery({ queryKey: ['latest-inflow', currency], queryFn: async () => (await getLatestInflow(currency)) ?? null });
export const useAllocationSetup = (incomeSourceId: string) =>
  useQuery({ queryKey: ['allocation-setup', incomeSourceId], queryFn: () => getAllocationSetup(incomeSourceId) });
export const useCardTopUps = (currency: string) =>
  useQuery({ queryKey: ['card-top-ups', currency], queryFn: () => getCardTopUps(currency) });

/**
 * A currency's spending screen: this period (with its spends) or, before this period's income
 * is allocated, the last one; null when the currency has no spending-period income source.
 */
export const useSpending = (currency: string | undefined) =>
  useQuery({
    queryKey: ['spending', currency],
    enabled: !!currency,
    queryFn: async () => {
      const current = await getSpendingPeriod(currency as string, today());
      if (!current) return null;
      const previous = current.started
        ? null
        : await getSpendingPeriod(currency as string, addDays(current.period.start, -1));
      const shown = current.started ? current : previous?.started ? previous : null;
      const items = shown ? await getSpendingItems(shown) : [];
      return { current, previous: previous?.started ? previous : null, items };
    },
  });

/**
 * A write: runs `fn`, then refreshes every query. `onSaved` runs once the refreshed data is in,
 * so it can navigate to a screen that depends on what was just written.
 */
/** The screen a save was made on, as a pattern (the log names saves by screen). */
const currentRoute = () => routePattern(window.location.hash.replace(/^#/, '') || '/');

export function useSave<TInput, TResult>(
  fn: (input: TInput) => Promise<TResult>,
  options: { onSaved?: (result: TResult, input: TInput) => void } = {},
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, input) => {
      record('save', `${currentRoute()} ok`);
      await queryClient.invalidateQueries();
      options.onSaved?.(result, input);
    },
    // Only the kind of error: repository messages can name subsections and amounts.
    onError: (error) => record('save', `${currentRoute()} failed (${error instanceof Error ? error.name : 'error'})`),
  });
}
