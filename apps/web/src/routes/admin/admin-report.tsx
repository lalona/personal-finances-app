/**
 * One report for the admin (M18, `/admin/:id`): everything sent, the diagnostic info with Copy,
 * the status and reply the user sees in My reports, and private notes.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { REPORT_LIMITS, REPORT_STATUSES, type ReportStatusValue, replyMailto } from '@sfa/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useParams } from 'react-router';
import { z } from 'zod';
import type { AdminReport } from '@/admin/backend';
import { Field, NativeSelect, SaveError, textareaClass } from '@/components/form';
import { BackHeader, Badge, Card, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button, buttonVariants } from '@/components/ui/button';
import { STATUS_LABELS, STATUS_TONES, TYPE_LABELS } from '@/feedback/labels';
import { cn } from '@/lib/utils';
import { useAdmin } from './admin-layout';

const timeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

export function AdminReportPage() {
  const { id = '' } = useParams();
  const { backend } = useAdmin();
  const report = useQuery({ queryKey: ['admin', 'report', id], queryFn: () => backend.getReport(id), staleTime: 0 });
  const notes = useQuery({ queryKey: ['admin', 'notes', id], queryFn: () => backend.getNotes(id), staleTime: 0 });

  return (
    <Page>
      <BackHeader to="/admin" title="Report" backLabel="Back to reports" />
      {report.isPending ? (
        <Loading />
      ) : report.error ? (
        <LoadError error={report.error} />
      ) : !report.data ? (
        <p className="text-base text-muted-foreground">There's no report with this ID.</p>
      ) : (
        <>
          <ReportCard report={report.data} />
          <StatusForm key={report.data.id} report={report.data} />
          {notes.isPending ? (
            <Loading />
          ) : notes.error ? (
            <LoadError error={notes.error} />
          ) : (
            <NotesForm key={report.data.id} id={report.data.id} text={notes.data} />
          )}
        </>
      )}
    </Page>
  );
}

function ReportCard({ report }: { report: AdminReport }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{TYPE_LABELS[report.type]}</Badge>
          <Badge tone={STATUS_TONES[report.status.status]}>{STATUS_LABELS[report.status.status]}</Badge>
          {report.createdAt && (
            <span className="text-sm text-muted-foreground">{timeFormat.format(new Date(report.createdAt))}</span>
          )}
        </div>
        <h2 className="text-xl font-semibold break-words">{report.title}</h2>
        <p className="text-base whitespace-pre-wrap break-words">{report.body}</p>
      </Card>

      <section aria-labelledby="sent-with" className="flex flex-col gap-3">
        <SectionTitle id="sent-with">Sent with it</SectionTitle>
        <dl className="divide-y rounded-2xl border bg-card px-5 text-base">
          <div className="flex items-center justify-between gap-3 py-3">
            <dt className="font-semibold">Email</dt>
            <dd className="flex min-w-0 items-center gap-2 text-muted-foreground">
              {report.contactEmail ? (
                <>
                  <span className="truncate">{report.contactEmail}</span>
                  <a
                    href={replyMailto(report.contactEmail, report.title)}
                    className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'shrink-0')}
                  >
                    Email
                  </a>
                </>
              ) : (
                'None'
              )}
            </dd>
          </div>
          <div className="flex justify-between gap-3 py-3">
            <dt className="font-semibold">App</dt>
            <dd className="text-muted-foreground">
              {report.appVersion} · data v{report.dbVersion ?? '?'}
            </dd>
          </div>
          <div className="flex flex-col gap-1 py-3">
            <dt className="font-semibold">Platform</dt>
            <dd className="text-muted-foreground">{report.platform}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="diagnostics" className="flex flex-col gap-3">
        <SectionTitle
          id="diagnostics"
          right={
            report.diagnostics && (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  void navigator.clipboard
                    .writeText(report.diagnostics ?? '')
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false))
                }
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )
          }
        >
          Diagnostic info
        </SectionTitle>
        {report.diagnostics ? (
          <pre
            data-testid="admin-diagnostics"
            className="max-h-80 overflow-auto rounded-2xl border bg-card p-4 font-mono text-xs whitespace-pre"
          >
            {report.diagnostics}
          </pre>
        ) : (
          <p className="text-base text-muted-foreground">Not included.</p>
        )}
      </section>
    </>
  );
}

/** The reply a granted sync access request gets unless the admin wrote one (M19). */
export const ADDED_REPLY = "You've been added. Open Settings → Connect Google Drive.";

const statusSchema = z.object({
  status: z.enum(REPORT_STATUSES),
  reply: z
    .string()
    .max(REPORT_LIMITS.reply, `Keep the reply under ${REPORT_LIMITS.reply.toLocaleString('en-US')} characters`),
});
type StatusValues = z.infer<typeof statusSchema>;

function StatusForm({ report }: { report: AdminReport }) {
  const id = useId();
  const { backend } = useAdmin();
  const queryClient = useQueryClient();
  const form = useForm<StatusValues>({
    resolver: zodResolver(statusSchema),
    defaultValues: { status: report.status.status, reply: report.status.reply ?? '' },
  });
  const save = useMutation({
    mutationFn: (values: StatusValues) =>
      backend.setStatus(report.id, { status: values.status, reply: values.reply.trim() || null }),
    onSuccess: async (_, values) => {
      form.reset(values);
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
  });
  const errors = form.formState.errors;
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <SectionTitle id={`${id}-title`}>Answer</SectionTitle>
      <form
        className="flex flex-col gap-4 rounded-2xl border bg-card p-5"
        noValidate
        onSubmit={form.handleSubmit((values) => save.mutate(values))}
      >
        <Field label="Status" htmlFor={`${id}-status`}>
          <NativeSelect id={`${id}-status`} {...form.register('status')}>
            {REPORT_STATUSES.map((s: ReportStatusValue) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field
          label="Reply"
          htmlFor={`${id}-reply`}
          error={errors.reply?.message}
          hint="Shown to the user in My reports."
        >
          <textarea
            id={`${id}-reply`}
            rows={4}
            className={textareaClass}
            aria-invalid={!!errors.reply}
            aria-describedby={`${id}-reply-hint`}
            {...form.register('reply')}
          />
        </Field>
        <SaveError error={save.error} />
        <Button type="submit" disabled={save.isPending}>
          Save answer
        </Button>
        {report.type === 'sync_access' && (
          <Button
            type="button"
            variant="outline"
            disabled={save.isPending}
            onClick={() => {
              // Add the account in Google Cloud first (google-drive-setup.md, "Invite someone").
              const reply = form.getValues('reply').trim() || ADDED_REPLY;
              save.mutate({ status: 'added', reply });
            }}
          >
            Mark as added
          </Button>
        )}
        <p role="status" className="text-sm text-muted-foreground">
          {save.isSuccess && !form.formState.isDirty ? 'Saved. The user sees it next time they open My reports.' : ''}
        </p>
      </form>
    </section>
  );
}

const notesSchema = z.object({
  text: z
    .string()
    .max(REPORT_LIMITS.notes, `Keep notes under ${REPORT_LIMITS.notes.toLocaleString('en-US')} characters`),
});
type NotesValues = z.infer<typeof notesSchema>;

function NotesForm({ id: reportId, text }: { id: string; text: string }) {
  const id = useId();
  const { backend } = useAdmin();
  const queryClient = useQueryClient();
  const form = useForm<NotesValues>({ resolver: zodResolver(notesSchema), defaultValues: { text } });
  const save = useMutation({
    mutationFn: (values: NotesValues) => backend.setNotes(reportId, values.text),
    onSuccess: async (_, values) => {
      form.reset(values);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'notes', reportId] });
    },
  });
  const errors = form.formState.errors;
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <SectionTitle id={`${id}-title`}>Notes</SectionTitle>
      <form
        className="flex flex-col gap-4 rounded-2xl border bg-card p-5"
        noValidate
        onSubmit={form.handleSubmit((values) => save.mutate(values))}
      >
        <Field label="Notes (only you see these)" htmlFor={`${id}-notes`} error={errors.text?.message}>
          <textarea
            id={`${id}-notes`}
            rows={4}
            className={textareaClass}
            aria-invalid={!!errors.text}
            {...form.register('text')}
          />
        </Field>
        <SaveError error={save.error} />
        <Button type="submit" variant="outline" disabled={save.isPending}>
          Save notes
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {save.isSuccess && !form.formState.isDirty ? 'Notes saved.' : ''}
        </p>
      </form>
    </section>
  );
}
