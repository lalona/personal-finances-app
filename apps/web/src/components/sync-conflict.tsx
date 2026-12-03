/**
 * SyncConflict: both this device and another changed the data since they last synced. Copies
 * can't be merged, so the user picks one. Shown over any screen; "Decide later" closes it and
 * nothing syncs until a copy is chosen.
 */
import { useQuery } from '@tanstack/react-query';
import { CloudAlert } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useState } from 'react';
import { ChoiceCards, SaveError } from '@/components/form';
import { Button } from '@/components/ui/button';
import { getHistory } from '@/db/repo';
import { saveBackup } from '@/lib/backup';
import { chooseCopy, deviceLabel, postponeConflict, type SyncState, useSync } from '@/sync/controller';

type Choice = 'backup-then-remote' | 'use-remote' | 'keep-local';

/** "9:14 AM" today, "Dec 2, 9:14 AM" otherwise. */
const timeOf = (iso: string) => {
  const d = new Date(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('en-US', {
    ...(sameDay ? {} : { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
};

/** What this device holds that the other copy doesn't: entries saved since the last sync. */
function useLocalChanges(since: string | null) {
  return useQuery({
    queryKey: ['local-changes', since],
    queryFn: async () => {
      const items = (await getHistory()).filter((i) => !since || new Date(i.createdAt) > new Date(since));
      return {
        count: items.length,
        lastAt: items[0]?.createdAt ?? null,
        titles: [...new Set(items.map((i) => i.title))].slice(0, 3),
      };
    },
  });
}

export function SyncConflictDialog() {
  const sync = useSync();
  if (sync.status !== 'conflict' || !sync.conflict || sync.conflictHidden) return null;
  return <Conflict sync={sync} />;
}

function Conflict({ sync }: { sync: SyncState }) {
  const [choice, setChoice] = useState<Choice>('backup-then-remote');
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const local = useLocalChanges(sync.lastSyncAt);
  const remote = sync.conflict;
  const provider = sync.provider?.name ?? 'Google Drive';
  const kind = deviceLabel().split(' · ')[0] ?? 'Desktop';
  const thisDevice = `this ${kind === 'Desktop' ? 'computer' : kind.toLowerCase()}`;
  const other = remote?.savedFrom?.split(' · ')[0] ?? 'the other device';
  const changes = local.data
    ? local.data.count === 0
      ? 'its changes'
      : `the ${local.data.count === 1 ? 'change' : `${local.data.count} changes`}`
    : 'its changes';

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (choice === 'backup-then-remote') {
        const result = await saveBackup();
        if (result === 'cancelled') return;
      }
      await chooseCopy(choice === 'keep-local' ? 'keep-local' : 'use-remote');
    } catch (e) {
      setError(e instanceof Error ? e : new Error(String(e)));
    } finally {
      setBusy(false);
    }
  };

  const options = [
    {
      value: 'backup-then-remote' as const,
      label: `Save a backup, then use ${provider}`,
      description: `${capitalize(thisDevice)}'s copy is saved as a .sqlite file first, so you can re-enter ${changes} on top of the newer copy.`,
    },
    {
      value: 'use-remote' as const,
      label: `Use ${provider}'s copy`,
      description: `${capitalize(changes)} on ${thisDevice} are lost.`,
    },
    {
      value: 'keep-local' as const,
      label: `Keep ${thisDevice}'s copy`,
      description: `Replaces the copy in ${provider}. Whatever was changed on ${other}${
        sync.lastSyncAt ? ` since ${timeOf(sync.lastSyncAt)}` : ''
      } is lost.`,
    },
  ];
  const submitLabel = {
    'backup-then-remote': `Save backup and use ${provider}`,
    'use-remote': `Use ${provider}'s copy`,
    'keep-local': `Keep ${thisDevice}'s copy`,
  }[choice];

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && postponeConflict()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background" />
        <DialogPrimitive.Content
          aria-describedby="sync-conflict-description"
          className="fixed inset-0 z-50 mx-auto flex w-full max-w-md flex-col bg-background outline-none"
        >
          <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-5 pt-8 pb-6">
            <span className="grid size-14 place-items-center rounded-2xl bg-warning-soft text-warning" aria-hidden>
              <CloudAlert className="size-6" />
            </span>
            <DialogPrimitive.Title className="font-display text-3xl font-semibold">
              A newer copy is in {provider}
            </DialogPrimitive.Title>
            <p id="sync-conflict-description" className="text-lg text-muted-foreground">
              Both {thisDevice} and another device changed your finances since they last synced. Copies can't be merged,
              so pick one to keep.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1 rounded-2xl border bg-card p-4">
                <span className="text-sm text-muted-foreground">{capitalize(thisDevice)}</span>
                <span className="text-lg font-semibold">
                  {local.data
                    ? local.data.count === 0
                      ? sync.lastSyncAt
                        ? 'Setup changes'
                        : 'Its own data'
                      : `${local.data.count} change${local.data.count === 1 ? '' : 's'}`
                    : '…'}
                </span>
                <span className="text-sm text-muted-foreground">
                  {local.data?.lastAt
                    ? `Last at ${timeOf(local.data.lastAt)} · ${local.data.titles.join(', ')}`
                    : sync.lastSyncAt
                      ? `Since ${timeOf(sync.lastSyncAt)}`
                      : 'Never synced'}
                </span>
              </div>
              <div className="flex flex-col gap-1 rounded-2xl border bg-card p-4">
                <span className="text-sm text-muted-foreground">{provider}</span>
                <span className="text-lg font-semibold">Newer</span>
                <span className="text-sm text-muted-foreground">
                  {remote?.modifiedTime ? `Saved ${timeOf(remote.modifiedTime)}` : 'Saved'}
                  {remote?.savedFrom ? ` from ${remote.savedFrom}` : ''}
                </span>
              </div>
            </div>
            <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">Keep which copy?</h2>
            <ChoiceCards label="Keep which copy?" columns={1} value={choice} onChange={setChoice} options={options} />
            <p className="rounded-2xl bg-secondary p-4 text-base text-muted-foreground">
              Until you choose, {thisDevice} won't sync. You can still look around, but new entries wait.
            </p>
            <SaveError error={error ?? (sync.error ? new Error(sync.error) : null)} />
          </div>
          <div className="flex flex-col gap-2 border-t px-5 py-4">
            <Button className="w-full" disabled={busy} onClick={submit}>
              {submitLabel}
            </Button>
            <Button variant="ghost" className="w-full" disabled={busy} onClick={postponeConflict}>
              Decide later
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
