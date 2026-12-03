/** Setup step 2: every place money is kept, with today's balance, and where each income lands. */
import { useState } from 'react';
import { Link } from 'react-router';
import { NativeSelect } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { AddButton, BottomBar, List, LoadError, Loading, Note, Page, SectionTitle } from '@/components/screen';
import { buttonVariants } from '@/components/ui/button';
import { createLocation, type NewLocation, setIncomeLandingLocation } from '@/db/repo';
import { useAccounts, useHousehold, useIncomeSources, useSave } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { AccountForm } from '../accounts/account-form';
import { AccountRow } from '../accounts/account-row';
import { SetupHeader } from './setup-chrome';

export function SetupAccountsPage() {
  const household = useHousehold();
  const accounts = useAccounts();
  const sources = useIncomeSources();
  const [adding, setAdding] = useState(false);
  const add = useSave((input: NewLocation) => createLocation(input));
  const land = useSave(({ id, locationId }: { id: string; locationId: string }) =>
    setIncomeLandingLocation(id, locationId),
  );

  const error = household.error ?? accounts.error ?? sources.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data || !sources.data) return <Loading />;
  const home = household.data.homeCurrency;

  return (
    <>
      <Page>
        <SetupHeader
          step={2}
          canClose
          title="Where is your money?"
          description="Add every place you keep money: bank accounts, cash, cards. Each one has a single currency."
        />
        {accounts.data.length > 0 && (
          <List label="Accounts">
            {accounts.data.map((a) => (
              <AccountRow key={a.id} account={a} homeCurrency={home} actions={false} />
            ))}
          </List>
        )}
        <AddButton
          onClick={() => {
            add.reset();
            setAdding(true);
          }}
        >
          Add account
        </AddButton>

        {sources.data.length > 0 && (
          <section aria-labelledby="landing-title" className="flex flex-col gap-3 pt-2">
            <SectionTitle id="landing-title">Where income lands</SectionTitle>
            <List label="Where income lands">
              {sources.data.map((s) => {
                const options = accounts.data.filter((a) => a.currency === s.currency && a.kind !== 'credit_card');
                return (
                  <li key={s.id} className="flex items-center justify-between gap-4 px-5 py-3">
                    <label htmlFor={`landing-${s.id}`} className="flex flex-col">
                      <span className="text-lg font-semibold">{s.name}</span>
                      <span className="text-sm text-muted-foreground">{s.currency}</span>
                    </label>
                    <div className="w-44">
                      <NativeSelect
                        id={`landing-${s.id}`}
                        value={s.defaultLocationId ?? ''}
                        disabled={options.length === 0}
                        onChange={(e) => e.target.value && land.mutate({ id: s.id, locationId: e.target.value })}
                      >
                        {!s.defaultLocationId && (
                          <option value="">{options.length ? 'Choose' : `Add a ${s.currency} account`}</option>
                        )}
                        {options.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                  </li>
                );
              })}
            </List>
          </section>
        )}
        <Note tone="neutral">
          Enter today's balance for each account. In step 4 you split those totals across your subsections.
        </Note>
      </Page>

      <BottomBar>
        <Link to="/setup/basics" className={cn(buttonVariants({ variant: 'outline' }), 'w-28')}>
          Back
        </Link>
        <Link to="/setup/subsections" className={cn(buttonVariants(), 'flex-1')}>
          Continue to subsections
        </Link>
      </BottomBar>

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title="New account"
        formId="account-form"
        submitLabel="Add account"
        pending={add.isPending}
        error={add.error}
      >
        <AccountForm
          id="account-form"
          homeCurrency={home}
          onSubmit={(input) => add.mutate(input, { onSuccess: () => setAdding(false) })}
        />
      </FormDialog>
    </>
  );
}
