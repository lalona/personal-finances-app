import { useMutation } from '@tanstack/react-query';
import { ChevronLeft } from 'lucide-react';
import { Link } from 'react-router';
import { useDatabase } from '@/components/database-gate';
import { Button } from '@/components/ui/button';
import { exportDatabase } from '@/db/client';

/** Placeholder settings: storage status and a working backup export. Milestone 6 builds the full screen. */
export function SettingsPage() {
  const { data } = useDatabase();
  const backup = useMutation({
    mutationFn: async () => {
      const bytes = await exportDatabase();
      const blob = new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' });
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement('a'), {
        href: url,
        download: `simple-financial-app-${new Date().toISOString().slice(0, 10)}.sqlite`,
      });
      link.click();
      URL.revokeObjectURL(url);
    },
  });
  return (
    <main className="flex flex-1 flex-col gap-4 p-5">
      <Link to="/" className="flex h-9 items-center gap-1 text-sm font-medium text-muted-foreground">
        <ChevronLeft className="size-4" aria-hidden /> Home
      </Link>
      <h1 className="font-display text-3xl font-semibold">Settings</h1>
      <dl className="divide-y rounded-xl border bg-card px-4 text-sm">
        <Row label="Storage" value={data?.persistent ? 'Saved on this device' : 'Memory only'} />
        <Row label="Data version" value={String(data?.schemaVersion ?? '…')} />
        <Row label="SQLite" value={data?.sqliteVersion ?? '…'} />
      </dl>
      <Button variant="outline" onClick={() => backup.mutate()} disabled={backup.isPending}>
        Export backup
      </Button>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between py-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
