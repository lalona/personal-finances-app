import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { CrashScreen } from '@/components/crash-screen';
import { OpenElsewhere } from '@/components/open-elsewhere';
import { openDatabase } from '@/db/client';

export const databaseQueryKey = ['database'] as const;

export function useDatabase() {
  return useQuery({ queryKey: databaseQueryKey, queryFn: openDatabase });
}

/** Opens the database (running migrations) before any screen renders. */
export function DatabaseGate({ children }: { children: ReactNode }) {
  const { data, error, isPending } = useDatabase();
  if (isPending) {
    return <p className="p-6 text-sm text-muted-foreground">Opening your data…</p>;
  }
  if (error) {
    return (
      <CrashScreen
        error={error}
        where="opening the database"
        title="Your data couldn't be opened"
        message="The app couldn't open the data on this device. Restarting often helps; if it doesn't, report the problem."
      />
    );
  }
  if (data.unsaved === 'locked') return <OpenElsewhere />;
  return (
    <>
      {!data.persistent && (
        <p role="status" className="m-5 mb-0 rounded-xl bg-warning-soft p-3 text-sm text-warning">
          This browser can't store data on the device, so nothing will be saved. Try a regular (not private) window in
          Chrome, Edge or Safari.
        </p>
      )}
      {children}
    </>
  );
}
