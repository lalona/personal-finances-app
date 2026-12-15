/** v2 History: every movement, newest first (or one location's or bucket's), and one movement's screen. */
import { today } from '@sfa/core';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { SaveError } from '@/components/form';
import { BackHeader, Badge, Card, List, LoadError, Loading, Note, Page } from '@/components/screen';
import { Button } from '@/components/ui/button';
import { replaceMovement, reverseMovement } from '@/db-v2/repo';
import { centsToInput, formatDate } from '@/lib/format';
import { useSave } from '@/lib/queries';
import {
  useV2AllBuckets,
  useV2AllLocations,
  useV2Household,
  useV2MovementDetail,
  useV2Movements,
} from '@/lib/v2-queries';
import { MovementForm } from './add-movement';
import { v2Amount } from './layout';

const PAGE = 50;

/** Names for locations and buckets, archived ones included. */
function useNames() {
  const locations = useV2AllLocations();
  const buckets = useV2AllBuckets();
  const loc = new Map((locations.data ?? []).map((l) => [l.id, l]));
  const bucket = new Map((buckets.data ?? []).map((b) => [b.id, b.name]));
  return {
    ready: !!locations.data && !!buckets.data,
    error: locations.error ?? buckets.error,
    location: (id: string) => loc.get(id),
    pair: (locationId: string, bucketId: string) =>
      `${loc.get(locationId)?.name ?? '?'} / ${bucket.get(bucketId) ?? '?'}`,
  };
}

export function V2HistoryPage() {
  const [params] = useSearchParams();
  const locationId = params.get('location') ?? undefined;
  const bucketId = params.get('bucket') ?? undefined;
  const [limit, setLimit] = useState(PAGE);
  const household = useV2Household();
  const names = useNames();
  const movements = useV2Movements({ locationId, bucketId, limit: limit + 1 });
  const buckets = useV2AllBuckets();
  const error = household.error ?? names.error ?? movements.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !names.ready || !movements.data || !buckets.data) return <Loading />;
  const home = household.data.homeCurrency;
  const rows = movements.data.slice(0, limit);
  const more = movements.data.length > limit;
  const subject = locationId
    ? names.location(locationId)?.name
    : bucketId
      ? buckets.data.find((b) => b.id === bucketId)?.name
      : undefined;
  const back = locationId ? `/v2/locations/${locationId}` : bucketId ? `/v2/buckets/${bucketId}` : '/v2';

  return (
    <Page className="pt-2">
      <BackHeader to={back} title="History" description={subject} />
      {rows.length === 0 ? (
        <p className="text-base text-muted-foreground">No movements yet.</p>
      ) : (
        <List label="Movements">
          {rows.map((m) => (
            <li key={m.id}>
              <Link to={`/v2/movements/${m.id}`} className="flex items-center gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base">
                    {m.reversesId && <span className="text-muted-foreground">Undo · </span>}
                    {names.pair(m.fromLocationId, m.fromBucketId)}
                  </span>
                  <span className="truncate text-sm text-muted-foreground">
                    → {names.pair(m.toLocationId, m.toBucketId)} · {formatDate(m.occurredOn)}
                  </span>
                </div>
                <span className="text-base font-semibold">
                  {v2Amount(m.amountOut, names.location(m.fromLocationId)?.currency ?? home, home)}
                </span>
              </Link>
            </li>
          ))}
        </List>
      )}
      {more && (
        <Button variant="outline" onClick={() => setLimit(limit + PAGE)}>
          Show more
        </Button>
      )}
    </Page>
  );
}

export function V2MovementPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const household = useV2Household();
  const names = useNames();
  const detail = useV2MovementDetail(id);
  const undo = useSave(() => reverseMovement(id, today()));
  const error = household.error ?? names.error ?? detail.error;
  if (error) return <LoadError error={error} />;
  if (!household.data || !names.ready || !detail.data) return <Loading />;
  const home = household.data.homeCurrency;
  const { movement: m, undoneBy, undoes, canChange } = detail.data;
  const fromCur = names.location(m.fromLocationId)?.currency ?? home;
  const toCur = names.location(m.toLocationId)?.currency ?? home;

  return (
    <Page className="pt-2">
      <BackHeader to="/v2/history" backLabel="History" title="Movement" />
      <section className="flex flex-col gap-1">
        <p className="text-4xl font-semibold tracking-tight">{v2Amount(m.amountOut, fromCur, home)}</p>
        {fromCur !== toCur && (
          <p className="text-base text-muted-foreground">Arrived as {v2Amount(m.amountIn, toCur, home)}</p>
        )}
        <p className="text-sm text-muted-foreground">{formatDate(m.occurredOn, true)}</p>
      </section>
      <Card className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm text-muted-foreground">From</span>
          <span className="text-base">{names.pair(m.fromLocationId, m.fromBucketId)}</span>
        </div>
        <div className="flex flex-col gap-0.5">
          <span className="text-sm text-muted-foreground">To</span>
          <span className="text-base">{names.pair(m.toLocationId, m.toBucketId)}</span>
        </div>
        {m.note && (
          <div className="flex flex-col gap-0.5">
            <span className="text-sm text-muted-foreground">Note</span>
            <span className="text-base">{m.note}</span>
          </div>
        )}
        {(m.loanId || m.plannedId || m.countId) && (
          <div className="flex gap-2">
            {m.loanId && <Badge>Loan</Badge>}
            {m.plannedId && <Badge>Planned</Badge>}
            {m.countId && <Badge>Count</Badge>}
          </div>
        )}
      </Card>
      {undoneBy && (
        <Note tone="neutral">
          Undone on {formatDate(undoneBy.occurredOn, true)}.{' '}
          <Link to={`/v2/movements/${undoneBy.id}`} className="font-semibold text-primary">
            See the undo
          </Link>
        </Note>
      )}
      {undoes && (
        <Note tone="neutral">
          This undoes a movement from {formatDate(undoes.occurredOn, true)}.{' '}
          <Link to={`/v2/movements/${undoes.id}`} className="font-semibold text-primary">
            See it
          </Link>
        </Note>
      )}
      {canChange && (
        <div className="flex gap-3">
          <Link
            to={`/v2/movements/${m.id}/edit`}
            className="flex h-12 flex-1 items-center justify-center rounded-lg border border-input bg-card text-base font-semibold hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            Edit
          </Link>
          <Button
            variant="destructive"
            className="flex-1"
            disabled={undo.isPending}
            onClick={() => undo.mutate(undefined)}
          >
            Undo
          </Button>
        </div>
      )}
      {canChange && (
        <p className="text-sm text-muted-foreground">
          Undo writes the same amount going back, so history keeps both. Edit undoes this one and saves the new version.
        </p>
      )}
      <SaveError error={undo.error} />
      {undo.isSuccess && (
        <Button variant="outline" onClick={() => navigate('/v2/history')}>
          Back to history
        </Button>
      )}
    </Page>
  );
}

export function V2EditMovementPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const detail = useV2MovementDetail(id);
  const names = useNames();
  const household = useV2Household();
  const save = useSave((input: Parameters<typeof replaceMovement>[1]) => replaceMovement(id, input, today()));
  const error = detail.error ?? names.error ?? household.error;
  if (error) return <LoadError error={error} />;
  if (!detail.data || !names.ready || !household.data) return <Loading />;
  const m = detail.data.movement;
  if (!detail.data.canChange) {
    return (
      <Page className="pt-2">
        <BackHeader to={`/v2/movements/${id}`} title="Edit movement" />
        <Note tone="warning">This movement was undone or is an undo, so it can't be edited.</Note>
      </Page>
    );
  }
  const fromCur = names.location(m.fromLocationId)?.currency ?? household.data.homeCurrency;
  const toCur = names.location(m.toLocationId)?.currency ?? fromCur;
  return (
    <MovementForm
      title="Edit movement"
      cancelTo={`/v2/movements/${id}`}
      submitLabel="Save changes"
      save={save}
      initial={{
        amountOut: centsToInput(m.amountOut, fromCur),
        amountIn: fromCur === toCur ? '' : centsToInput(m.amountIn, toCur),
        fromLocation: m.fromLocationId,
        fromBucket: m.fromBucketId,
        toLocation: m.toLocationId,
        toBucket: m.toBucketId,
        occurredOn: m.occurredOn,
        note: m.note ?? '',
      }}
      onSubmit={(input) =>
        save.mutate(input, { onSuccess: (newId) => navigate(`/v2/movements/${newId}`, { replace: true }) })
      }
    />
  );
}
