/** New account, with a card's own cap, payoff time and weekly prepay. */
import { useNavigate } from 'react-router';
import { SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { createLocation, type NewLocation } from '@/db/repo';
import { useHousehold, useSave } from '@/lib/queries';
import { AccountForm } from './account-form';

export function NewAccountPage() {
  const navigate = useNavigate();
  const household = useHousehold();
  const save = useSave((input: NewLocation) => createLocation(input));
  if (household.error) return <LoadError error={household.error} />;
  if (!household.data) return <Loading />;
  return (
    <>
      <Page>
        <FormHeader title="New account" cancelTo="/accounts" />
        <AccountForm
          id="new-account"
          homeCurrency={household.data.homeCurrency}
          onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/accounts') })}
        />
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="new-account" className="flex-1" disabled={save.isPending}>
          Add account
        </Button>
      </BottomBar>
    </>
  );
}
