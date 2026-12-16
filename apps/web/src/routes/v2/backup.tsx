/**
 * v2's backups in Settings (save, download, restore) and the restore dialog, also offered on Setup so a
 * new device can start from a v2 backup. Only v2 files are accepted; v1's backups stay with v1.
 */
import { useId, useRef, useState } from 'react';
import { Field, SaveError } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { List, SectionTitle } from '@/components/screen';
import { Input } from '@/components/ui/input';
import { useSave } from '@/lib/queries';
import { downloadV2Backup, restoreV2Backup, saveV2Backup } from '@/lib/v2-backup';

const MESSAGES = {
  shared: 'Backup shared.',
  downloaded: 'Backup saved to this device.',
  cancelled: null,
} as const;

function ActionRow({
  title,
  detail,
  onClick,
  disabled,
}: {
  title: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-12 w-full flex-col items-start px-4 py-3 text-left disabled:opacity-60"
    >
      <span className="text-base">{title}</span>
      <span className="text-sm text-muted-foreground">{detail}</span>
    </button>
  );
}

export function V2DataSection({ onRestored }: { onRestored: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const backup = useSave(saveV2Backup, { onSaved: (r) => setMessage(MESSAGES[r]) });
  const download = useSave(downloadV2Backup, { onSaved: (r) => setMessage(MESSAGES[r]) });
  return (
    <section className="flex flex-col gap-3" aria-labelledby="your-data">
      <SectionTitle id="your-data">Your data</SectionTitle>
      <List label="Your data">
        <li>
          <ActionRow
            title="Save a backup"
            detail="Share the new version's .sqlite file to Drive, email or Files"
            disabled={backup.isPending}
            onClick={() => {
              setMessage(null);
              backup.mutate(undefined);
            }}
          />
        </li>
        <li>
          <ActionRow
            title="Download a backup"
            detail="Save the .sqlite file to this device"
            disabled={download.isPending}
            onClick={() => {
              setMessage(null);
              download.mutate(undefined);
            }}
          />
        </li>
        <li>
          <ActionRow
            title="Restore from backup"
            detail="Replaces the new version's data on this device"
            onClick={() => setRestoring(true)}
          />
        </li>
      </List>
      <p className="text-sm text-muted-foreground">
        These are the new version's backups. The current version's data and backups are kept separately.
      </p>
      {message && (
        <p role="status" className="rounded-xl bg-primary-soft p-3 text-base">
          {message}
        </p>
      )}
      <SaveError error={backup.error ?? download.error} />
      {restoring && <V2RestoreDialog onClose={() => setRestoring(false)} onRestored={onRestored} />}
    </section>
  );
}

export function V2RestoreDialog({ onClose, onRestored }: { onClose: () => void; onRestored: () => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const restore = useSave(restoreV2Backup, { onSaved: onRestored });
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Restore from backup"
      formId={`${id}-form`}
      submitLabel="Replace everything"
      pending={restore.isPending}
      error={restore.error}
    >
      <form
        id={`${id}-form`}
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (file) restore.mutate(file);
          else input.current?.click();
        }}
      >
        <p className="text-base">
          Everything in the new version on this device is replaced by the backup: locations, buckets, plans and history.
          Save a backup first if you might want today's copy back. The current version isn't touched.
        </p>
        <Field label="Backup file" htmlFor={`${id}-file`}>
          <Input
            ref={input}
            id={`${id}-file`}
            type="file"
            accept=".sqlite,.sqlite3,.db,application/vnd.sqlite3,application/x-sqlite3"
            className="h-auto py-3"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </Field>
      </form>
    </FormDialog>
  );
}
