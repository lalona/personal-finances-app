/**
 * Request sync access (M19, `/feedback/new?type=sync_access`). Google Drive sync is invite-only:
 * the developer adds each Google account as a test user by hand, then marks the request as added.
 * The Google email is required (it's also the contact email); the note is optional; no diagnostics.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { EMAIL_PATTERN, newId, REPORT_LIMITS, type ReportPayload } from '@sfa/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { useDatabase } from '@/components/database-gate';
import { Field, SaveError, textareaClass } from '@/components/form';
import { BottomBar, FormHeader, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { feedbackEnabled, reportQueue } from '@/feedback';
import { platformText } from '@/lib/diagnostics';
import { syncAccessKey } from '@/lib/sync-access';
import { useSync } from '@/sync/controller';
import { schemaVersion } from './schema-version';

const schema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter the Google email you’ll connect with')
    .max(REPORT_LIMITS.contactEmail)
    .refine((v) => EMAIL_PATTERN.test(v), 'Enter an email like name@gmail.com'),
  note: z
    .string()
    .trim()
    .max(REPORT_LIMITS.body, `Keep it under ${REPORT_LIMITS.body.toLocaleString('en-US')} characters`),
});
type Values = z.infer<typeof schema>;

export function SyncAccessForm() {
  const id = useId();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const database = useDatabase();
  const sync = useSync();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', note: '' } });
  const send = useMutation({
    // Offline too: the queue keeps it and sends it later.
    networkMode: 'always',
    mutationFn: async (values: Values) => {
      const payload: ReportPayload = {
        id: newId(),
        type: 'sync_access',
        title: 'Sync access',
        body: values.note,
        contactEmail: values.email,
        appVersion: __APP_VERSION__,
        dbVersion: database.data?.schemaVersion ?? (await schemaVersion(queryClient)),
        platform: platformText(!!sync.account),
        diagnostics: null,
      };
      return reportQueue.submit(payload);
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: syncAccessKey });
      navigate('/feedback', { replace: true, state: { sent: result } });
    },
  });
  const errors = form.formState.errors;

  if (!feedbackEnabled) {
    return (
      <Page>
        <FormHeader title="Request sync access" cancelTo="/settings" />
        <p className="text-base text-muted-foreground">Sending requests isn't set up in this version of the app.</p>
      </Page>
    );
  }

  return (
    <>
      <Page>
        <FormHeader title="Request sync access" cancelTo="/settings" />
        <p className="text-base text-muted-foreground">
          Google Drive sync is invite-only for now. The developer adds your Google account by hand; My reports shows
          when you’ve been added.
        </p>
        <form
          id={`${id}-form`}
          className="flex flex-col gap-5"
          noValidate
          onSubmit={form.handleSubmit((values) => send.mutate(values))}
        >
          <Field
            label="Google email"
            htmlFor={`${id}-email`}
            error={errors.email?.message}
            hint="The Gmail you’ll connect Google Drive with. The developer also uses it to reply."
          >
            <Input
              id={`${id}-email`}
              type="email"
              inputMode="email"
              autoComplete="email"
              aria-invalid={!!errors.email}
              aria-describedby={`${id}-email-hint`}
              {...form.register('email')}
            />
          </Field>
          <Field label="Note (optional)" htmlFor={`${id}-note`} error={errors.note?.message}>
            <textarea
              id={`${id}-note`}
              rows={4}
              maxLength={REPORT_LIMITS.body}
              className={textareaClass}
              aria-invalid={!!errors.note}
              {...form.register('note')}
            />
          </Field>
          <SaveError error={send.error} />
        </form>
      </Page>
      <BottomBar>
        <div className="flex w-full flex-col gap-2">
          <p className="text-center text-sm text-muted-foreground">
            Sent to the app's developer. Your accounts and amounts aren't sent.
          </p>
          <Button type="submit" form={`${id}-form`} className="w-full" disabled={send.isPending}>
            Request access
          </Button>
        </div>
      </BottomBar>
    </>
  );
}
