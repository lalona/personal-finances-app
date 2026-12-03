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
