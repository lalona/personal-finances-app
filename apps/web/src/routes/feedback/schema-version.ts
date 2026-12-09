import type { QueryClient } from '@tanstack/react-query';
import { databaseQueryKey } from '@/components/database-gate';
import { openDatabase } from '@/db/client';

/**
 * The database version (`user_version`) for the report. This screen works without the database
 * gate, so it may still be opening: wait a moment, and send null if it can't be opened.
 */
export async function schemaVersion(queryClient: QueryClient): Promise<number | null> {
  try {
    const opened = await Promise.race([
      queryClient.ensureQueryData({ queryKey: databaseQueryKey, queryFn: openDatabase }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
    ]);
    return opened?.schemaVersion ?? null;
  } catch {
    return null;
  }
}
