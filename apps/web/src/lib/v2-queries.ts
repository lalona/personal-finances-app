/**
 * TanStack Query hooks around the v2 repositories. Keys start with 'v2' so they never mix with v1's.
 * `useSave` (lib/queries.ts) invalidates every query after a write, v1's and v2's alike.
 */
import { addDays, type IsoDate, today } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import {
  getBucketBalances,
  getBucketDetail,
  getBucketLocationIds,
  getBucketProgress,
  getComingUp,
  getCountScreen,
  getHousehold,
  getKeptBuckets,
  getLoanDetail,
  getLoans,
  getLocationBalances,
  getLocationBucketIds,
  getLocationDetail,
  getMovementDetail,
  getOccurrence,
  getOpenCovers,
  getPlanned,
  getRepeatingCover,
  getShortcut,
  getSpendingCard,
  homeShortcuts,
  listBuckets,
  listLocations,
  listMovements,
  listShortcuts,
} from '@/db-v2/repo';

export const useV2Household = () =>
  useQuery({ queryKey: ['v2', 'household'], queryFn: async () => (await getHousehold()) ?? null });
export const useV2Locations = () => useQuery({ queryKey: ['v2', 'locations'], queryFn: () => listLocations() });
export const useV2Buckets = () => useQuery({ queryKey: ['v2', 'buckets'], queryFn: () => listBuckets() });
export const useV2LocationBalances = () =>
  useQuery({ queryKey: ['v2', 'location-balances'], queryFn: getLocationBalances });
export const useV2BucketBalances = () => useQuery({ queryKey: ['v2', 'bucket-balances'], queryFn: getBucketBalances });
export const useV2SpendingCard = () =>
  useQuery({ queryKey: ['v2', 'spending-card', today()], queryFn: () => getSpendingCard(today()) });
export const useV2RecentMovements = (limit = 5) =>
  useQuery({ queryKey: ['v2', 'movements', limit], queryFn: () => listMovements({ limit }) });
export const useV2LocationDetail = (id: string) =>
  useQuery({ queryKey: ['v2', 'location', id], queryFn: () => getLocationDetail(id) });
export const useV2BucketDetail = (id: string) =>
  useQuery({ queryKey: ['v2', 'bucket', id, today()], queryFn: () => getBucketDetail(id, today()) });
export const useV2Movements = (filter: { locationId?: string; bucketId?: string; limit?: number }) =>
  useQuery({ queryKey: ['v2', 'movements', filter], queryFn: () => listMovements(filter) });
export const useV2MovementDetail = (id: string) =>
  useQuery({ queryKey: ['v2', 'movement', id], queryFn: () => getMovementDetail(id) });
/** Every location and bucket, archived ones too: history still names them. */
export const useV2AllLocations = () =>
  useQuery({ queryKey: ['v2', 'locations', 'all'], queryFn: () => listLocations({ includeArchived: true }) });
export const useV2AllBuckets = () =>
  useQuery({ queryKey: ['v2', 'buckets', 'all'], queryFn: () => listBuckets({ includeArchived: true }) });
export const useV2BucketProgress = () =>
  useQuery({ queryKey: ['v2', 'bucket-progress', today()], queryFn: () => getBucketProgress(today()) });
/** Home's Coming up: what's due in the next two weeks, overdue ones first. */
export const useV2ComingUp = () =>
  useQuery({ queryKey: ['v2', 'coming-up', today()], queryFn: () => getComingUp(addDays(today(), 14)) });
export const useV2Occurrence = (plannedId: string, dueOn: string) =>
  useQuery({ queryKey: ['v2', 'occurrence', plannedId, dueOn], queryFn: () => getOccurrence(plannedId, dueOn) });
export const useV2Planned = (id: string) =>
  useQuery({ queryKey: ['v2', 'planned', id], queryFn: () => getPlanned(id) });
/** Open loans, with what's left and the next repayment. */
export const useV2Loans = () =>
  useQuery({ queryKey: ['v2', 'loans', today()], queryFn: () => getLoans({ today: today() }) });
export const useV2LoanDetail = (id: string) =>
  useQuery({ queryKey: ['v2', 'loan', id, today()], queryFn: () => getLoanDetail(id, today()) });
export const useV2CountScreen = (locationId: string) =>
  useQuery({ queryKey: ['v2', 'count', locationId], queryFn: () => getCountScreen(locationId), enabled: !!locationId });
/** A place's open covers, which a new movement from it can join. */
export const useV2OpenCovers = (locationId: string, bucketId: string) =>
  useQuery({
    queryKey: ['v2', 'open-covers', locationId, bucketId],
    queryFn: () => getOpenCovers({ locationId, bucketId }),
    enabled: !!locationId && !!bucketId,
  });
/** For each of your locations, the buckets its forms offer (kept there, Unassigned, or holding money). */
export const useV2KeptBuckets = () => useQuery({ queryKey: ['v2', 'kept-buckets'], queryFn: getKeptBuckets });
export const useV2LocationBucketIds = (locationId: string) =>
  useQuery({ queryKey: ['v2', 'location-buckets', locationId], queryFn: () => getLocationBucketIds(locationId) });
export const useV2BucketLocationIds = (bucketId: string) =>
  useQuery({
    queryKey: ['v2', 'bucket-locations', bucketId],
    queryFn: () => getBucketLocationIds(bucketId),
    enabled: !!bucketId,
  });
/** A place's repeating cover, if any: movements leaving it are covered by themselves (M32). */
export const useV2Shortcuts = () => useQuery({ queryKey: ['v2', 'shortcuts'], queryFn: listShortcuts });
export const useV2Shortcut = (id: string | null) =>
  useQuery({ queryKey: ['v2', 'shortcut', id], queryFn: () => getShortcut(id as string), enabled: !!id });
export const useV2HomeShortcuts = (notNow: Record<string, string>) =>
  useQuery({
    queryKey: ['v2', 'home-shortcuts', today(), notNow],
    queryFn: () => homeShortcuts(today() as IsoDate, notNow),
  });
export const useV2RepeatingCover = (locationId: string, bucketId: string) =>
  useQuery({
    queryKey: ['v2', 'repeating-cover', locationId, bucketId],
    queryFn: () => getRepeatingCover({ locationId, bucketId }),
    enabled: !!locationId && !!bucketId,
  });
