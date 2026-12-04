/**
 * Edit account: its name and, for a card, its cap, payoff weeks and prepay. The type and
 * currency are locked once it has entries. Archiving needs a zero balance, and asks where
 * income that lands here should land from now on.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Field, NativeSelect, SaveError } from '@/components/form';
import { FormDialog } from '@/components/form-dialog';
import { BottomBar, FormHeader, List, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import {
  type AccountSummary,
  archiveLocation,
  getArchivePlan,
  getLocation,
  type IncomeSourceRow,
  isLocationLocked,
  type NewLocation,
  updateLocation,
} from '@/db/repo';
import { formatAmount } from '@/lib/format';
import { useAccounts, useHousehold, useIncomeSources, useSave } from '@/lib/queries';
import { AccountForm } from './account-form';

export function EditAccountPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const household = useHousehold();
  const accounts = useAccounts();
  const sources = useIncomeSources();
  const row = useQuery({ queryKey: ['location', id], queryFn: () => getLocation(id) });
  const locked = useQuery({ queryKey: ['location-locked', id], queryFn: () => isLocationLocked(id) });
  const save = useSave((input: NewLocation) => updateLocation(id, input));
  const [archiving, setArchiving] = useState(false);

  const error = household.error ?? accounts.error ?? sources.error ?? row.error ?? locked.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !accounts.data || !sources.data || !row.data || locked.data === undefined) return <Loading />;
  const home = household.data.homeCurrency;
  const account = accounts.data.find((a) => a.id === id);
  const balance = account?.balanceCents ?? 0;
  const landing = sources.data.filter((s) => s.defaultLocationId === id);

  return (
    <>
      <Page>
        <FormHeader title="Edit account" cancelTo="/accounts" />
        <AccountForm
          id="edit-account"
          homeCurrency={home}
          initial={row.data}
          locked={locked.data}
          onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/accounts') })}
        />
        <SaveError error={save.error} />

        <section className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-5">
          <h2 className="text-lg font-semibold">Close this account</h2>
          <p className="text-base text-muted-foreground">
            {balance === 0
              ? 'It disappears from your lists. Its past entries stay in your history.'
              : `It holds ${formatAmount(balance, row.data.currency, home)}. Move the money to another account first, then archive it.`}
          </p>
          <Button variant="destructive" onClick={() => setArchiving(true)} disabled={balance !== 0}>
            Archive account
          </Button>
        </section>
      </Page>
      <BottomBar>
        <Button type="submit" form="edit-account" className="flex-1" disabled={save.isPending}>
          Save changes
        </Button>
      </BottomBar>
      {archiving && (
        <ArchiveAccountDialog
          account={row.data}
          landing={landing}
          others={accounts.data.filter(
            (a) => a.id !== id && a.currency === row.data.currency && a.kind !== 'credit_card',
          )}
          onClose={() => setArchiving(false)}
        />
      )}
    </>
  );
}

function ArchiveAccountDialog({
  account,
  landing,
  others,
  onClose,
}: {
  account: { id: string; name: string; currency: string };
  landing: IncomeSourceRow[];
  others: AccountSummary[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [moveTo, setMoveTo] = useState<Record<string, string>>(() =>
    Object.fromEntries(landing.map((s) => [s.id, others[0]?.id ?? ''])),
  );
  const plan = useQuery({ queryKey: ['archive-plan', account.id], queryFn: () => getArchivePlan(account.id) });
  const allOthers = useAccounts().data?.filter((a) => a.id !== account.id && a.currency === account.currency) ?? [];
  const [sharesTo, setSharesTo] = useState<string | null>(null);
  const target = sharesTo ?? plan.data?.suggestedLocationId ?? allOthers[0]?.id ?? null;
  const settle = !!plan.data && (plan.data.shares.length > 0 || plan.data.mainsHere.length > 0);
  const archive = useSave(() => archiveLocation(account.id, moveTo, { moveSharesTo: target }));

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Archive ${account.name}`}
      formId="archive-account"
      submitLabel="Archive account"
      pending={archive.isPending}
      error={archive.error}
    >
      <form
        id="archive-account"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          archive.mutate(undefined, { onSuccess: () => navigate('/accounts') });
        }}
      >
        <p className="text-base text-muted-foreground">
          {landing.length === 0
            ? 'No income lands here. Its past entries stay in your history.'
            : others.length === 0
              ? `Income lands here. Add another ${landing[0]?.currency} account first, so it has somewhere to land.`
              : 'Choose where each income lands from now on.'}
        </p>
        {settle && plan.data && (
          <>
            <p className="text-base text-muted-foreground">
              {[
                plan.data.shares.length > 0
                  ? `${plan.data.shares.map((x) => x.name).join(', ')} still ${plan.data.shares.length === 1 ? 'has' : 'have'} money here that cancels out.`
                  : null,
                plan.data.mainsHere.length > 0
                  ? `${plan.data.mainsHere.map((x) => x.name).join(', ')} ${plan.data.mainsHere.length === 1 ? 'keeps its' : 'keep their'} money here.`
                  : null,
              ]
                .filter(Boolean)
                .join(' ')}{' '}
              Choose where that goes from now on. Nothing moves; only whose money is where.
            </p>
            <Field label="Keep it in" htmlFor="archive-shares-to">
              <NativeSelect id="archive-shares-to" value={target ?? ''} onChange={(e) => setSharesTo(e.target.value)}>
                {allOthers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </>
        )}
        {landing.length > 0 && others.length > 0 && (
          <List>
            {landing.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <label htmlFor={`land-${s.id}`} className="text-base font-semibold">
                  {s.name}
                </label>
                <div className="w-44">
                  <NativeSelect
                    id={`land-${s.id}`}
                    value={moveTo[s.id] ?? ''}
                    onChange={(e) => setMoveTo({ ...moveTo, [s.id]: e.target.value })}
                  >
                    {others.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </li>
            ))}
          </List>
        )}
      </form>
    </FormDialog>
  );
}
