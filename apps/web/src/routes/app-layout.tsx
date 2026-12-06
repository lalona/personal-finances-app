import { Outlet } from 'react-router';
import { DatabaseGate } from '@/components/database-gate';
import { SyncConflictDialog } from '@/components/sync-conflict';
import { UpdatePrompt } from '@/components/update-prompt';

/** Phone-first column. A wider desktop layout comes later (see plan/roadmap.md). */
export function AppLayout() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <DatabaseGate>
        <Outlet />
        <SyncConflictDialog />
      </DatabaseGate>
      <UpdatePrompt />
    </div>
  );
}

/**
 * Screens that must work even when the database can't be opened (reporting a problem about it):
 * the same column, without the database gate.
 */
export function PlainLayout() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <Outlet />
    </div>
  );
}
