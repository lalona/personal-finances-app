/**
 * Report a problem or suggest an idea (M17, `/feedback/new?type=problem|idea`). Sent to the app's
 * developer through the feedback sender; when it can't be sent now it waits on this device. The
 * crash screen opens it with the error already described (router state `crash`).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { EMAIL_PATTERN, newId, REPORT_LIMITS, type ReportPayload, type ReportType } from '@sfa/core';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { databaseQueryKey, useDatabase } from '@/components/database-gate';
import { Field, SaveError } from '@/components/form';
import { BottomBar, FormHeader, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { openDatabase } from '@/db/client';
import { feedbackEnabled, reportQueue } from '@/feedback';
import { diagnosticsText, platformText } from '@/lib/diagnostics';
import { cn } from '@/lib/utils';
import { useSync } from '@/sync/controller';

const COPY = {
  problem: { title: 'Report a problem', body: 'What happened?', diagnostics: true },
  idea: { title: 'Suggest an idea', body: 'What would you like?', diagnostics: false },
} as const;

const schema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Give it a short title')
    .max(REPORT_LIMITS.title, `Keep the title under ${REPORT_LIMITS.title} characters`),
  body: z
    .string()
    .trim()
    .min(1, 'Say a little more')
    .max(REPORT_LIMITS.body, `Keep it under ${REPORT_LIMITS.body.toLocaleString('en-US')} characters`),
  email: z
    .string()
    .trim()
    .max(REPORT_LIMITS.contactEmail)
    .refine((v) => v === '' || EMAIL_PATTERN.test(v), 'Enter an email like name@example.com'),
  includeDiagnostics: z.boolean(),
});
type Values = z.infer<typeof schema>;

export const textareaClass =
  'min-h-32 w-full rounded-xl border border-input bg-card px-4 py-3 text-base shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive';

/**
 * The database version (`user_version`) for the report. This screen works without the database
 * gate, so it may still be opening: wait a moment, and send null if it can't be opened.
 */
async function schemaVersion(queryClient: QueryClient): Promise<number | null> {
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

/** What a crash passes to the form: a redacted description of the error. */
export interface CrashState {
  crash: string;
}

export function ReportFormPage() {
  const [params] = useSearchParams();
  const type: ReportType = params.get('type') === 'idea' ? 'idea' : 'problem';
  // A new form for each type, so the defaults follow it.
  return <ReportForm key={type} type={type} />;
}

function ReportForm({ type }: { type: ReportType }) {
  const id = useId();
  const navigate = useNavigate();
  const location = useLocation();
  const crash = (location.state as CrashState | null)?.crash ?? null;
  const copy = COPY[type];
  const database = useDatabase();
  const queryClient = useQueryClient();
  const sync = useSync();
  const [showIncluded, setShowIncluded] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: crash ? 'The app showed an error' : '',
      body: crash ? `The app said "Something went wrong":\n${crash}\n\nWhat I was doing: ` : '',
      email: '',
      includeDiagnostics: copy.diagnostics,
    },
  });
  const include = form.watch('includeDiagnostics');
  const platform = platformText(!!sync.account);
  const dbVersion = database.data?.schemaVersion ?? null;
  const always = `App ${__APP_VERSION__} · database version ${dbVersion ?? 'unknown'} · ${platform}`;
  const send = useMutation({
    // Run offline too: the queue keeps the report and says it's waiting (TanStack would pause it).
    networkMode: 'always',
    mutationFn: async (values: Values) => {
      const payload: ReportPayload = {
        id: newId(),
        type,
        title: values.title,
        body: values.body,
        contactEmail: values.email || null,
        appVersion: __APP_VERSION__,
        dbVersion: dbVersion ?? (await schemaVersion(queryClient)),
        platform,
        diagnostics: values.includeDiagnostics ? diagnosticsText() : null,
      };
      return reportQueue.submit(payload);
    },
    onSuccess: (result) => navigate('/feedback', { replace: true, state: { sent: result } }),
  });
  const errors = form.formState.errors;
  const cancelTo = crash ? '/' : '/settings';

  if (!feedbackEnabled) {
    return (
      <Page>
        <FormHeader title={copy.title} cancelTo={cancelTo} />
        <p className="text-base text-muted-foreground">Sending reports isn't set up in this version of the app.</p>
      </Page>
    );
  }

  return (
    <>
      <Page>
        <FormHeader title={copy.title} cancelTo={cancelTo} />
        <form
          id={`${id}-form`}
          className="flex flex-col gap-5"
          noValidate
          onSubmit={form.handleSubmit((values) => send.mutate(values))}
        >
          <Field label="Title" htmlFor={`${id}-title`} error={errors.title?.message}>
            <Input
              id={`${id}-title`}
              autoComplete="off"
              maxLength={REPORT_LIMITS.title}
              aria-invalid={!!errors.title}
              {...form.register('title')}
            />
          </Field>
          <Field label={copy.body} htmlFor={`${id}-body`} error={errors.body?.message}>
            <textarea
              id={`${id}-body`}
              rows={6}
              maxLength={REPORT_LIMITS.body}
              className={textareaClass}
              aria-invalid={!!errors.body}
              {...form.register('body')}
            />
          </Field>
          <Field
            label="Email (optional)"
            htmlFor={`${id}-email`}
            error={errors.email?.message}
            hint="Without an email we can't follow up with you directly. You can check its status in Settings → My reports."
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

          <section className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
            <div className="flex items-start gap-3">
              <Controller
                control={form.control}
                name="includeDiagnostics"
                render={({ field }) => (
                  <Checkbox
                    id={`${id}-diagnostics`}
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                    className="mt-0.5"
                  />
                )}
              />
              <label htmlFor={`${id}-diagnostics`} className="flex flex-col gap-0.5">
                <span className="text-base font-semibold">Include diagnostic info</span>
                <span className="text-sm text-muted-foreground">
                  What the app did recently: screens opened, saves, sync and errors. No amounts or names.
                </span>
              </label>
            </div>
            <button
              type="button"
              aria-expanded={showIncluded}
              aria-controls={`${id}-included`}
              onClick={() => setShowIncluded((v) => !v)}
              className="flex min-h-11 items-center gap-1 self-start rounded px-1 text-base font-semibold text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              See what's included
              <ChevronDown className={cn('size-5 transition-transform', showIncluded && 'rotate-180')} aria-hidden />
            </button>
            {showIncluded && (
              <div id={`${id}-included`} className="flex flex-col gap-2">
                <p className="text-sm text-muted-foreground">Always sent:</p>
                <p className="rounded-lg bg-secondary/60 p-3 font-mono text-xs break-words">{always}</p>
                {include ? (
                  <>
                    <p className="text-sm text-muted-foreground">And the diagnostic log:</p>
                    <pre
                      data-testid="diagnostics-preview"
                      className="max-h-64 overflow-auto rounded-lg bg-secondary/60 p-3 font-mono text-xs whitespace-pre-wrap"
                    >
                      {diagnosticsText()}
                    </pre>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">The diagnostic log isn't included.</p>
                )}
              </div>
            )}
          </section>
          <SaveError error={send.error} />
        </form>
      </Page>
      <BottomBar>
        <div className="flex w-full flex-col gap-2">
          <p className="text-center text-sm text-muted-foreground">
            Sent to the app's developer. Your accounts and amounts aren't sent.
          </p>
          <Button type="submit" form={`${id}-form`} className="w-full" disabled={send.isPending}>
            Send
          </Button>
        </div>
      </BottomBar>
    </>
  );
}
