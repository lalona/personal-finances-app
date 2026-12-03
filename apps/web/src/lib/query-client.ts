import { QueryClient } from '@tanstack/react-query';

/** The app's one query client. Sync and restore use it to refresh every screen after a database swap. */
export const queryClient = new QueryClient({
  defaultOptions: {
    // Data is local: there is no server to refetch from, so don't refetch on focus.
    queries: { staleTime: Number.POSITIVE_INFINITY, refetchOnWindowFocus: false, retry: false },
  },
});
