/** v2 Settings: look, plan settings, the weekly spending bucket, backups, help and the way back to v1. */
import { Link, useNavigate } from 'react-router';
import { Field, NativeSelect, SaveError, Segmented } from '@/components/form';
import { List, LoadError, Loading, SectionTitle } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { type Theme, updateHousehold } from '@/db-v2/repo';
import { feedbackEnabled } from '@/feedback';
import { setAppVersion } from '@/lib/app-version';
import { useSave } from '@/lib/queries';
import { useV2Buckets, useV2Household } from '@/lib/v2-queries';
import { V2DataSection } from './backup';
import { TabPage } from './layout';
import { BucketSelect } from './pickers';
import { DAYS_FROM_SUNDAY } from './setup';
import { V2SyncSection } from './sync';

export function V2SettingsPage() {
  const navigate = useNavigate();
  const household = useV2Household();
  const buckets = useV2Buckets();
  const save = useSave(updateHousehold);
  const error = household.error ?? buckets.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !buckets.data) return <Loading />;
  const h = household.data;

  return (
    <TabPage>
      <h1 className="font-display text-2xl font-semibold">Settings</h1>

      <section className="flex flex-col gap-3" aria-labelledby="look">
        <SectionTitle id="look">Look</SectionTitle>
        <Segmented<Theme>
          label="Theme"
          value={h.theme}
          onChange={(theme) => save.mutate({ theme })}
          options={[
            { value: 'dark', label: 'Dark' },
            { value: 'light', label: 'Light' },
            { value: 'system', label: 'Follow phone' },
          ]}
        />
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="plan">
        <SectionTitle id="plan">Plan</SectionTitle>
        <Field label="Weekly spending bucket" htmlFor="spending-bucket" hint="Home shows what's left in it.">
          <BucketSelect
            id="spending-bucket"
            placeholder="None"
            buckets={buckets.data.filter((b) => !b.systemRole)}
            value={h.spendingBucketId ?? ''}
            onChange={(e) => save.mutate({ spendingBucketId: e.target.value || null })}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Weeks start on" htmlFor="week-start">
            <NativeSelect
              id="week-start"
              value={String(h.weekStartsOn)}
              onChange={(e) => save.mutate({ weekStartsOn: Number(e.target.value) })}
            >
              {DAYS_FROM_SUNDAY.map((d, i) => (
                <option key={d} value={String(i)}>
                  {d}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Weeks per month" htmlFor="weeks-per-month">
            <NativeSelect
              id="weeks-per-month"
              value={String(h.weeksPerMonthTenths)}
              onChange={(e) => save.mutate({ weeksPerMonthTenths: Number(e.target.value) as 40 | 43 })}
            >
              <option value="43">4.3</option>
              <option value="40">4</option>
            </NativeSelect>
          </Field>
        </div>
        <SaveError error={save.error} />
        <List label="Plan settings">
          <li>
            <Link to="/v2/shortcuts" className="flex min-h-12 items-center px-4 text-base">
              Shortcuts
            </Link>
          </li>
        </List>
      </section>

      <V2SyncSection />

      <V2DataSection onRestored={() => navigate('/v2')} />

      {feedbackEnabled && (
        <section className="flex flex-col gap-2" aria-labelledby="help">
          <SectionTitle id="help">Help</SectionTitle>
          <List label="Help">
            <li>
              <a href="#/feedback/new" className="flex min-h-12 items-center px-4 text-base">
                Report a problem or suggest an idea
              </a>
            </li>
            <li>
              <a href="#/feedback" className="flex min-h-12 items-center px-4 text-base">
                My reports
              </a>
            </li>
          </List>
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="version">
        <SectionTitle id="version">Version</SectionTitle>
        <p className="text-base text-muted-foreground">
          The previous version's data is kept separately and isn't changed. You can still open it on this device.
        </p>
        <Button
          variant="outline"
          onClick={() => {
            setAppVersion('v1');
            navigate('/');
          }}
        >
          Use the previous version
        </Button>
      </section>
    </TabPage>
  );
}
