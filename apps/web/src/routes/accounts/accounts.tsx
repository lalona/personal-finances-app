/** Accounts: where money physically sits, grouped by currency, and the planning rates. */
import { formatRate, type RateE8 } from '@sfa/core';
import { useState } from 'react';
import { Link } from 'react-router';
import { RateDialog } from '@/components/rate-dialog';
import { BackHeader, BottomBar, List, LoadError, Loading, Page, SectionTitle } from '@/components/screen';
import { Button, buttonVariants } from '@/components/ui/button';
import { formatAmount, formatDate } from '@/lib/format';
import { useAccounts, useHousehold, usePlanningRates } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AccountRow } from './account-row';

export function AccountsPage() {
  const household = useHousehold();
  const accounts = useAccounts();
  const rates = usePlanningRates();
  const [rateFor, setRateFor] = useState<{ from: string; to: string; current?: number } | null>(null);
  const error = household.error ?? accounts.error ?? rates.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data || !rates.data) return <Loading />;
  const home = household.data.homeCurrency;
  const currencies = [...new Set(accounts.data.map((a) => a.currency))].sort((a, b) =>
    a === home ? -1 : b === home ? 1 : a.localeCompare(b),
  );
  const foreign = currencies.filter((c) => c !== home);

  return (
    <>
      <Page>
        <BackHeader
          to="/"
          title="Accounts"
          description="Where your money physically sits. Each account holds one currency."
          action={
            <Link to="/reconcile" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Count
            </Link>
          }
        />
        {accounts.data.length === 0 && <p className="text-base text-muted-foreground">No accounts yet.</p>}
        {currencies.map((currency) => {
          const list = accounts.data.filter((a) => a.currency === currency);
          const total = list.reduce((sum, a) => sum + a.balanceCents, 0);
          return (
            <section key={currency} aria-labelledby={`accounts-${currency}`} className="flex flex-col gap-3">
              <SectionTitle
                id={`accounts-${currency}`}
                right={<span className="font-semibold text-foreground">{formatAmount(total, currency, home)}</span>}
              >
                {currency}
              </SectionTitle>
              <List label={`${currency} accounts`}>
                {list.map((a) => (
                  <AccountRow key={a.id} account={a} homeCurrency={home} />
                ))}
              </List>
            </section>
          );
        })}

        {foreign.length > 0 && (
          <section aria-labelledby="planning-rate" className="flex flex-col gap-3">
            <SectionTitle id="planning-rate">Planning rate</SectionTitle>
            <List>
              {foreign.map((currency) => {
                const rate = rates.data.find(
                  (r) =>
                    (r.fromCurrency === home && r.toCurrency === currency) ||
                    (r.fromCurrency === currency && r.toCurrency === home),
                );
                return (
                  <li key={currency} className="flex items-center justify-between gap-3 px-5 py-4">
                    <div className="flex flex-col">
                      <span className="text-lg font-semibold">
                        {rate
                          ? `1 ${rate.fromCurrency} = ${formatRate(rate.rateE8 as RateE8, 4)} ${rate.toCurrency}`
                          : `No ${home} → ${currency} rate`}
                      </span>
                      <span className="text-sm text-muted-foreground">
                        Pessimistic rate for estimates{rate ? ` · set ${formatDate(rate.effectiveDate)}` : ''}
                      </span>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-11 rounded-full"
                      aria-label={`Update the ${currency} planning rate`}
                      onClick={() =>
                        setRateFor({
                          from: rate?.fromCurrency ?? home,
                          to: rate?.toCurrency ?? currency,
                          current: rate?.rateE8,
                        })
                      }
                    >
                      {rate ? 'Update' : 'Set'}
                    </Button>
                  </li>
                );
              })}
            </List>
          </section>
        )}
      </Page>
      <BottomBar>
        <Link to="/move" className={cn(buttonVariants(), 'flex-1')}>
          Move money
        </Link>
        <Link to="/accounts/new" className={buttonVariants({ variant: 'outline' })}>
          Add account
        </Link>
      </BottomBar>
      {rateFor && <RateDialog {...rateFor} onClose={() => setRateFor(null)} />}
    </>
  );
}
