/**
 * Close last week (WeekClose, WeekCloseOver): step 1 of allocating the spending-period income.
 * A leftover is kept or moved (nothing is pre-selected); an overspend comes out of the new week
 * or is covered from a subsection; the card is topped back up to its prepay.
 */
import { parseMoney } from '@sfa/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { ChoiceCards, Field, MoneyInput, NativeSelect, SaveError } from '@/components/form';
import { BackHeader, BottomBar, Card, LoadError, Loading, Page } from '@/components/screen';
import { SkipPeriodButton } from '@/components/skip-period';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { type AllocationSetup, type CardToTopUp, closeSpendingPeriod, getSpendingItems } from '@/db/repo';
import { centsToInput, formatAmount, formatDate, periodNoun } from '@/lib/format';
import { useAllocationSetup, useCardTopUps, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';

export function CloseWeekPage() {
  const { incomeSourceId = '' } = useParams();
  const setup = useAllocationSetup(incomeSourceId);
  const currency = setup.data?.income.source.currency ?? '';
  const cards = useCardTopUps(currency);
  const closing = setup.data?.closing ?? null;
  const items = useQuery({
    queryKey: ['spending-items', closing?.startEntryId],
    queryFn: () => (closing ? getSpendingItems(closing) : []),
    enabled: !!setup.data,
  });
  const error = setup.error ?? cards.error ?? items.error;
  if (error) return <LoadError error={error} />;
  if (!setup.data || !cards.data || !items.data) return <Loading />;
  if (!closing?.summary) return <Navigate to={`/allocate/${incomeSourceId}?closed=1`} replace />;
  const lastCount = items.data.find((i) => i.kind === 'adjustment')?.occurredOn ?? null;
  return <CloseWeekForm setup={setup.data} cards={cards.data} lastCount={lastCount} />;
}

function CloseWeekForm({
  setup,
  cards,
  lastCount,
}: {
  setup: AllocationSetup;
  cards: CardToTopUp[];
  lastCount: string | null;
}) {
  const navigate = useNavigate();
  const source = setup.income.source;
  const currency = source.currency;
  const home = setup.plan.homeCurrency;
  const show = (cents: number) => formatAmount(cents, currency, home);
  const noun = periodNoun(source.cadence);
  const closing = setup.closing;
  const s = closing?.summary;
  const left = s?.leftCents ?? 0;
  const over = left < 0;
  const pools = setup.plan.pools.find((p) => p.currency === currency);
  const subs = [...setup.plan.incomes.flatMap((i) => i.subsections), ...setup.plan.byHand]
    .filter((p) => p.subsection.currency === currency)
    .map((p) => ({ id: p.subsection.id, name: p.subsection.name, balanceCents: p.balanceCents }));
  const coverSources = [
    ...(pools ? [{ id: pools.unassignedId, name: 'Unassigned', balanceCents: pools.unassignedCents }] : []),
    ...subs,
  ].filter((x) => x.balanceCents > 0);

  const [choice, setChoice] = useState<'keep' | 'move' | null>(over ? 'keep' : null);
  const [target, setTarget] = useState((over ? coverSources[0]?.id : subs[0]?.id) ?? '');
  const [amount, setAmount] = useState(centsToInput(Math.abs(left), currency));
  const card = cards.find((c) => c.suggestedCents > 0) ?? null;
  const [pay, setPay] = useState(centsToInput(card?.suggestedCents ?? 0, currency));
  const [payFrom, setPayFrom] = useState(source.defaultLocationId ?? setup.locations[0]?.id ?? '');
  const [recordPayment, setRecordPayment] = useState(true);
  const save = useSave(closeSpendingPeriod, { onSaved: () => navigate(`/allocate/${source.id}?closed=1`) });

  const amountCents = parseMoney(amount, currency);
  const payCents = parseMoney(pay, currency);
  const moving = choice === 'move';
  const amountError =
    moving && (amountCents === null || amountCents <= 0 || amountCents > Math.abs(left))
      ? `Enter up to ${show(Math.abs(left))}`
      : undefined;
  const payError =
    card && recordPayment && (payCents === null || payCents < 0) ? 'Enter an amount, like 100.00' : undefined;
  const needsChoice = left > 0 && choice === null;

  const submit = () => {
    if (needsChoice || amountError || payError) return;
    save.mutate({
      currency,
      moveTo: !over && moving && amountCents ? { subsectionId: target, amountCents } : null,
      coverFrom: over && moving && amountCents ? { subsectionId: target, amountCents } : null,
      cardPayment:
        card && recordPayment && payCents
          ? { fromLocationId: payFrom, toLocationId: card.location.id, amountCents: payCents }
          : null,
    });
  };

  const period = closing?.period;
  // Spending money's share on the card (M9); before placement, the balance stands in for it.
  const cardBalance = card?.location.card?.spendingCents ?? card?.location.balanceCents ?? 0;
  const debtBefore = card?.location.card?.debtBeforeCents ?? 0;
  const prepay = card?.location.card?.prepayCents ?? null;

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title={
            <span className="flex flex-col">
              <span className="text-sm font-semibold text-muted-foreground">Allocate paycheck · step 1 of 2</span>
              Close last {noun}
            </span>
          }
        />
        <Card className={cn('flex flex-col gap-3', over && 'border-warning/30 bg-warning-soft')}>
          <p className="text-sm font-semibold text-muted-foreground">
            Last {noun}
            {period ? ` · ${formatDate(period.start)}–${formatDate(period.end)}` : ''}
          </p>
          <p className="flex flex-wrap items-baseline gap-3">
            <span className="font-display text-4xl font-semibold tabular-nums">
              {over ? `Over ${show(-left)}` : `Left ${show(left)}`}
            </span>
            <span className="text-base text-muted-foreground">
              spent {show((s?.spentCents ?? 0) + (s?.untrackedCents ?? 0))}
            </span>
          </p>
          <dl className="flex flex-col gap-1 text-base">
            <Line label="Available" value={show((s?.availableCents ?? 0) + (s?.addedCents ?? 0))} />
            <Line label="Logged spends" value={show(-(s?.spentCents ?? 0))} />
            {(s?.untrackedCents ?? 0) !== 0 && (
              <Line
                label={`Untracked${lastCount ? ` (count on ${formatDate(lastCount)})` : ''}`}
                value={show(-(s?.untrackedCents ?? 0))}
              />
            )}
            {(s?.movedOutCents ?? 0) > 0 && (
              <Line label="Moved to subsections" value={show(-(s?.movedOutCents ?? 0))} />
            )}
          </dl>
        </Card>

        {left !== 0 && (
          <section aria-labelledby="choice" className="flex flex-col gap-3">
            <h2 id="choice" className="text-lg font-semibold">
              {over ? `How do you want to cover the ${show(-left)}?` : `What should happen to the ${show(left)}?`}
            </h2>
            <ChoiceCards
              label={over ? 'How to cover it' : 'What happens to the leftover'}
              columns={1}
              value={choice}
              onChange={setChoice}
              options={
                over
                  ? [
                      {
                        value: 'keep',
                        label: `Take it from this ${noun}`,
                        description: `This ${noun} starts ${show(-left)} lower: "Carried from last ${noun} −${show(-left)}"`,
                      },
                      {
                        value: 'move',
                        label: 'Cover it from a subsection',
                        description: `All of it or part; the rest comes from this ${noun}`,
                      },
                    ]
                  : [
                      {
                        value: 'keep',
                        label: `Keep for next ${noun}`,
                        description: `Shows in this ${noun} as "Carried from last ${noun} +${show(left)}"`,
                      },
                      {
                        value: 'move',
                        label: 'Move to a subsection or goal',
                        description: `All of it or part; the rest stays for next ${noun}`,
                      },
                    ]
              }
            />
            {moving && (
              <div className="grid grid-cols-[1fr_8rem] gap-3">
                <Field label={over ? 'Cover from' : 'Move to'} htmlFor="close-target">
                  <NativeSelect id="close-target" value={target} onChange={(e) => setTarget(e.target.value)}>
                    {(over ? coverSources : subs).map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                        {over ? ` · ${show(x.balanceCents)}` : ''}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Amount" htmlFor="close-amount" error={amountError}>
                  <MoneyInput
                    id="close-amount"
                    className="text-right"
                    value={amount}
                    aria-invalid={!!amountError}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </Field>
              </div>
            )}
          </section>
        )}

        {card && (
          <Card className="flex flex-col gap-4">
            <h2 className="text-lg font-semibold">Top up your {card.location.name}</h2>
            <p className="text-base text-muted-foreground">
              {cardBalance > 0
                ? `It has ${show(cardBalance)} of last ${noun}'s prepay left. Paying ${show(card.suggestedCents)} brings it back to your ${show(prepay ?? 0)} ${noun === 'week' ? 'weekly' : ''} prepay.`
                : cardBalance < 0 && prepay
                  ? `It used all of the ${show(prepay)} prepay and ${show(-cardBalance)} more. Paying ${show(card.suggestedCents)} clears that and prepays this ${noun}'s ${show(prepay)}.`
                  : `Paying ${show(card.suggestedCents)} ${cardBalance < 0 ? 'clears what is owed' : `prepays this ${noun}`}.`}
              {debtBefore > 0
                ? ` Card debt from before (${show(debtBefore)}) isn't part of this; pay it from Move money.`
                : ''}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Pay" htmlFor="card-pay" error={payError}>
                <MoneyInput
                  id="card-pay"
                  value={pay}
                  aria-invalid={!!payError}
                  onChange={(e) => setPay(e.target.value)}
                />
              </Field>
              <Field label="From" htmlFor="card-from">
                <NativeSelect id="card-from" value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
                  {setup.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            <label htmlFor="record-payment" className="flex min-h-11 cursor-pointer items-center gap-3 text-base">
              <Checkbox
                id="record-payment"
                checked={recordPayment}
                onCheckedChange={(checked) => setRecordPayment(checked === true)}
              />
              Record this card payment
            </label>
          </Card>
        )}
        <SaveError error={save.error} />
        <SkipPeriodButton source={source} date={setup.income.nextPeriod.start} />
      </Page>
      <BottomBar>
        <div className="flex w-full flex-col items-center gap-2">
          <Button className="w-full" onClick={submit} disabled={needsChoice || save.isPending}>
            Continue to allocation
          </Button>
          {needsChoice && (
            <p className="text-sm text-muted-foreground">Choose what happens to the {show(left)} first</p>
          )}
        </div>
      </BottomBar>
    </>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
