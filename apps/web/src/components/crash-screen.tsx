/**
 * What the app shows when a screen throws (the router's error element) or the database can't be
 * opened (M17). Offers to report the problem, pre-filled with the redacted error, and to copy the
 * diagnostic info for sending some other way.
 */
import { describeError } from '@sfa/core';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { feedbackEnabled } from '@/feedback';
import { diagnosticsText, platformText, recordError } from '@/lib/diagnostics';
import type { CrashState } from '@/routes/feedback/report-form';

/** The router's error element: whatever a route threw while rendering or loading. */
export function RouteCrashScreen() {
  const error = useRouteError();
  return <CrashScreen error={error} where="screen" />;
}

export function CrashScreen({
  error,
  where,
  title = 'Something went wrong',
  message = "The app hit an error and couldn't show this screen. What you saved before is still on this device.",
}: {
  error: unknown;
  where: string;
  title?: string;
  message?: string;
}) {
  const navigate = useNavigate();
  const description = describeError(error);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const recorded = useRef(false);

  useEffect(() => {
    if (recorded.current) return;
    recorded.current = true;
    recordError(error, where);
  }, [error, where]);

  const info = () => `App ${__APP_VERSION__} · ${platformText(false)}\n${diagnosticsText()}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(info());
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 p-5" role="alert">
      <h1 className="font-display text-2xl font-semibold">{title}</h1>
      <p className="text-base leading-relaxed text-muted-foreground">{message}</p>
      <p className="rounded-xl bg-secondary/60 p-3 font-mono text-xs break-words whitespace-pre-wrap">{description}</p>
      <div className="flex flex-col gap-3">
        {feedbackEnabled && (
          <Button
            className="w-full"
            onClick={() =>
              navigate('/feedback/new?type=problem', { state: { crash: description } satisfies CrashState })
            }
          >
            Report this problem
          </Button>
        )}
        <Button variant="outline" className="w-full" onClick={() => void copy()}>
          Copy diagnostic info
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => window.location.assign(window.location.pathname)}>
          Restart the app
        </Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {copied === 'yes' && 'Copied. Paste it into an email or message to the developer.'}
      </p>
      {copied === 'failed' && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">Couldn't copy. Select the text below instead:</p>
          <pre className="max-h-64 overflow-auto rounded-lg bg-secondary/60 p-3 font-mono text-xs whitespace-pre-wrap">
            {info()}
          </pre>
        </div>
      )}
    </main>
  );
}
