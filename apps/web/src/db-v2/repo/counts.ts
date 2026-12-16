/**
 * Counting: what a location should hold, broken down by bucket, against what's really there. The
 * difference is explained with movements (untracked spending to an outside location, a fix to
 * Corrections) saved together with the count, until nothing is left to balance.
 */
import { newId } from '@sfa/core';
import { db } from '@/db-v2/client';
import { locationCount } from '@/db-v2/schema';
import { getLocationComposition } from './balances';
import { listBuckets } from './buckets';
import { assertDate, RepoError, requireContext, transaction } from './context';
import { getLocationDetail } from './details';
import { buildMovement, loadChecker, type MovementInput, movementInsert } from './movements';
import { spentLocationId, systemBucketId } from './setup';

export interface CountInput {
  locationId: string;
  countedOn: string;
  /** What's really there, in the location's currency. */
  actualAmount: number;
  /** Movements that explain the difference. */
  movements: MovementInput[];
}

/** What a location should hold now, with its buckets, for the Count screen. */
export async function getCountView(locationId: string) {
  const composition = await getLocationComposition(locationId);
  if (!composition.location) throw new RepoError('Unknown location');
  return { location: composition.location, expected: composition.total, buckets: composition.buckets };
}

/**
 * Everything the Count screen needs: what the location should hold by group and bucket, and the usual
 * other side of a balancing movement: the Spent location in its currency and the Corrections bucket.
 * Both are built in and created here the first time they're needed, so the bucket list comes with them.
 */
export async function getCountScreen(locationId: string) {
  const ctx = await requireContext();
  const detail = await getLocationDetail(locationId);
  if (detail.location.owner !== 'mine') throw new RepoError('Only your own locations can be counted');
  const spentId = await spentLocationId(ctx, detail.location.currency);
  const correctionsId = await systemBucketId(ctx, 'correction');
  const unassignedId = await systemBucketId(ctx, 'unassigned');
  const buckets = await listBuckets();
  return { detail, spentId, correctionsId, unassignedId, buckets };
}

/** How the given movements change one location's balance. */
export function effectOn(locationId: string, movements: readonly MovementInput[]): number {
  let effect = 0;
  for (const m of movements) {
    if (m.to.locationId === locationId) effect += m.amountIn ?? m.amountOut;
    if (m.from.locationId === locationId) effect -= m.amountOut;
  }
  return effect;
}

/**
 * Saves a count and its balancing movements in one transaction. The movements must bring the location
 * exactly to the counted amount; otherwise nothing is written and the error says what's left.
 */
export async function saveCount(input: CountInput): Promise<string> {
  assertDate(input.countedOn, 'The count date');
  if (!Number.isSafeInteger(input.actualAmount))
    throw new RepoError('The counted amount must be a whole number of cents');
  const checker = await loadChecker();
  const view = await getCountView(input.locationId);
  if (view.location.owner !== 'mine') throw new RepoError('Only your own locations can be counted');
  const left = input.actualAmount - view.expected - effectOn(input.locationId, input.movements);
  if (left !== 0) throw new RepoError(`The movements leave ${left} cents to balance`);
  const countId = newId();
  const movements = input.movements.map((m) => buildMovement(checker, m));
  await transaction([
    db.insert(locationCount).values({
      id: countId,
      householdId: checker.ctx.householdId,
      locationId: input.locationId,
      countedOn: input.countedOn,
      expectedAmount: view.expected,
      actualAmount: input.actualAmount,
    }),
    ...movements.map((m) => movementInsert(checker.ctx, m, { countId })),
  ]);
  return countId;
}
