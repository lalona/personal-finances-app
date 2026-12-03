/**
 * Resolve a count gap later: an account whose latest count left a gap open gets the same choice
 * as on the count (untracked spending, add it to spending money, or leave it open).
 */
import { today } from '@sfa/core';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ChoiceCards, SaveError } from '@/components/form';
import { BackHeader, BottomBar, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { adjustReconciliationGaps, type OpenGap } from '@/db/repo';
import { formatAmount, formatDate } from '@/lib/format';
import { useHousehold, useOpenGaps, useSave } from '@/lib/queries';

export function ResolveGapPage() {
  const { locationId = '' } = useParams();
  const household = useHousehold();
  const gaps = useOpenGaps();
  const error = household.error ?? gaps.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !gaps.data) return <Loading />;
  const gap = gaps.data.find((g) => g.locationId === locationId);
  if (!gap) {
    return (
      <Page>
        <BackHeader to="/accounts" backLabel="Accounts" title="Resolve gap" />
        <p className="text-base text-muted-foreground">This account has no open gap.</p>
      </Page>
    );
  }
  return <ResolveForm gap={gap} home={household.data.homeCurrency} />;
}

function ResolveForm({ gap, home }: { gap: OpenGap; home: string }) {
  const navigate = useNavigate();
  const [choice, setChoice] = useState<'record' | 'open'>('record');
  const save = useSave(() => adjustReconciliationGaps(gap.reconciliationId, today(), [gap.locationId]), {
    onSaved: () => navigate('/accounts'),
  });
  const show = (cents: number) => formatAmount(cents, gap.currency, home);
  const short = gap.differenceCents < 0;

  return (
    <>
      <Page>
        <BackHeader to="/accounts" backLabel="Accounts" title="Resolve gap" />
        <section className="flex flex-col gap-3 rounded-2xl bg-warning-soft p-5">
          <h2 className="text-lg font-semibold">
            {gap.locationName} was {show(Math.abs(gap.differenceCents))} {short ? 'short' : 'over'}
          </h2>
          <p className="text-base">
            Counted {show(gap.actualCents)} on {formatDate(gap.asOf)}; the app expected {show(gap.expectedCents)}.
          </p>
          <ChoiceCards
            label={`How to record ${gap.locationName}'s gap`}
            columns={1}
            value={choice}
            onChange={(v) => setChoice(v as 'record' | 'open')}
            options={[
              {
                value: 'record',
                label: short ? 'Untracked spending' : 'Add it to spending money',
                description: short
                  ? "Shows as Untracked in this week's spending"
                  : "Shows in this week's spending as found money",
              },
              { value: 'open', label: 'Leave it open', description: 'Keep the gap flagged until you find it' },
            ]}
          />
        </section>
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button
          className="w-full"
          disabled={save.isPending}
          onClick={() => (choice === 'open' ? navigate('/accounts') : save.mutate(undefined))}
        >
          {choice === 'open' ? 'Keep it open' : 'Record it'}
        </Button>
      </BottomBar>
    </>
  );
}
