/**
 * Where this device's request for sync access stands (M19), read when Settings opens. Asks the
 * developer's answer only while the request isn't added yet; offline it still answers.
 */
import { useQuery } from '@tanstack/react-query';
import { feedbackEnabled, reportQueue } from '@/feedback';

export const syncAccessKey = ['sync-access'] as const;

export function useSyncAccess(enabled: boolean) {
  return useQuery({
    queryKey: syncAccessKey,
    queryFn: () => reportQueue.syncAccess(),
    enabled: enabled && feedbackEnabled,
    staleTime: 0,
    networkMode: 'always',
  });
}
