/**
 * My reports (M17, `/feedback`): the reports sent from this device, with the developer's status
 * and reply, read when the screen opens. Reports still waiting are sent first.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { BackHeader, Badge, List, Loading, Note, Page } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import { feedbackEnabled, reportQueue } from '@/feedback';
import { dateFormat, STATUS_LABELS, STATUS_TONES, TYPE_LABELS } from '@/feedback/labels';
import type { ReportState } from '@/feedback/queue';
import { cn } from '@/lib/utils';

const myReportsKey = ['my-reports'] as const;

const STATE_BADGES: Record<ReportState, { label: string; tone: 'neutral' | 'primary' | 'warning' }> = {
  waiting: { label: 'Waiting to send', tone: 'warning' },
  not_sent: { label: 'Not sent', tone: 'warning' },
  received: { label: STATUS_LABELS.received, tone: STATUS_TONES.received },
  in_progress: { label: STATUS_LABELS.in_progress, tone: STATUS_TONES.in_progress },
  resolved: { label: STATUS_LABELS.resolved, tone: STATUS_TONES.resolved },
  wont_do: { label: STATUS_LABELS.wont_do, tone: STATUS_TONES.wont_do },
  added: { label: STATUS_LABELS.added, tone: STATUS_TONES.added },
};

export function MyReportsPage() {
  const location = useLocation();
  const sent = (location.state as { sent?: 'sent' | 'waiting' } | null)?.sent;
  const queryClient = useQueryClient();
  // `always`: offline it still lists this device's reports (TanStack would pause the query).
  const query = useQuery({
    queryKey: myReportsKey,
    queryFn: () => reportQueue.view(),
    staleTime: 0,
    networkMode: 'always',
  });

  // Back online: send what's waiting and read the answers again.
  useEffect(() => {
    const refresh = () => void queryClient.invalidateQueries({ queryKey: myReportsKey });
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [queryClient]);

  return (
    <Page>
      <BackHeader to="/settings" title="My reports" description="Reports sent from this device" />
      {sent === 'sent' && <Note>Sent. Thank you! Its status shows here when the developer looks at it.</Note>}
      {sent === 'waiting' && (
        <Note tone="warning">
          It couldn't be sent right now. It's saved on this device and will be sent when you're back online.
        </Note>
      )}
      {query.isPending ? (
        <Loading />
      ) : query.data ? (
        <>
          {!query.data.checked && (
            <Note tone="neutral">Couldn't check for answers right now. Showing what this device knows.</Note>
          )}
          {query.data.reports.length === 0 ? (
            <p className="text-base text-muted-foreground">You haven't sent any reports from this device.</p>
          ) : (
            <List label="My reports">
              {query.data.reports.map((report) => {
                const badge = STATE_BADGES[report.state];
                return (
                  <li key={report.id} className="flex flex-col gap-1.5 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <h2 className="text-base font-semibold break-words">{report.title}</h2>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {TYPE_LABELS[report.type]} · {dateFormat.format(new Date(report.createdAt))}
                    </p>
                    {report.state === 'not_sent' && (
                      <p className="text-sm text-muted-foreground">The server refused this report.</p>
                    )}
                    {report.reply && (
                      <div className="mt-1 rounded-xl bg-secondary/60 p-3 text-sm whitespace-pre-wrap">
                        <span className="font-semibold">Reply: </span>
                        {report.reply}
                      </div>
                    )}
                  </li>
                );
              })}
            </List>
          )}
        </>
      ) : null}
      {feedbackEnabled && (
        <div className="flex flex-col gap-3">
          <Link to="/feedback/new?type=problem" className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}>
            Report a problem
          </Link>
          <Link to="/feedback/new?type=idea" className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}>
            Suggest an idea
          </Link>
        </div>
      )}
    </Page>
  );
}
