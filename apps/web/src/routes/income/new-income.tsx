/** Add income source. */
import { useNavigate } from 'react-router';
import { SaveError } from '@/components/form';
import { BottomBar, FormHeader, LoadError, Loading, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { createIncomeSource, type IncomeSourceInput } from '@/db/repo';
import { useHousehold, useLocations, useSave } from '@/lib/queries';
import { IncomeForm } from './income-form';

export function NewIncomePage() {
  const navigate = useNavigate();
  const household = useHousehold();
  const locations = useLocations();
  const save = useSave((input: IncomeSourceInput) => createIncomeSource(input));
  const error = household.error ?? locations.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !locations.data) return <Loading />;

  return (
    <>
      <Page>
        <FormHeader title="Add income source" cancelTo="/income" />
        <IncomeForm
          id="new-income"
          homeCurrency={household.data.homeCurrency}
          locations={locations.data.filter((l) => l.kind !== 'credit_card')}
          onSubmit={(input) => save.mutate(input, { onSuccess: () => navigate('/income') })}
        />
        <SaveError error={save.error} />
      </Page>
      <BottomBar>
        <Button type="submit" form="new-income" className="flex-1" disabled={save.isPending}>
          Add income source
        </Button>
      </BottomBar>
    </>
  );
}
