import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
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
      <div role="alert" className="m-5 rounded-xl border border-destructive/30 bg-card p-4 text-sm">
        <p className="font-semibold text-destructive">Your data couldn't be opened.</p>
        <p className="mt-1 text-muted-foreground">{error.message}</p>
      </div>
    );
  }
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
