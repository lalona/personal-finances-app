import type { Cents, CurrencyCode, IsoDate } from '@sfa/core';

/**
 * v2 has three objects: locations (where money is), buckets (what it's for) and movements
 * (money going from one location/bucket pair to another). See plan/v2/spec.md.
 */

/** Yours counts as your money; outside is where money comes from or goes (Work, a store). */
export type LocationOwner = 'mine' | 'outside';

export type LocationKind = 'checking' | 'savings' | 'cash' | 'credit_card' | 'someone_else' | 'other' | 'outside';

export interface Location {
  id: string;
  name: string;
  /** Every location has one currency. */
  currency: CurrencyCode;
  owner: LocationOwner;
  kind: LocationKind;
  archivedAt?: string | null;
}

export interface Bucket {
  id: string;
  name: string;
  archivedAt?: string | null;
}

/** One side of a movement: a location and a bucket in it. */
export interface Pair {
  locationId: string;
  bucketId: string;
}

export interface Movement {
  /** UUIDv7: ledger order. */
  id: string;
  occurredOn: IsoDate;
  from: Pair;
  to: Pair;
  /** What left the origin, in the from location's currency. Always positive. */
  amountOut: Cents;
  /** What arrived at the destination, in the to location's currency. Equal to amountOut in one currency. */
  amountIn: Cents;
  note?: string | null;
  /** Set on a movement that undoes another one. */
  reversesId?: string | null;
  /** Set when this movement records an occurrence of a planned movement. */
  plannedId?: string | null;
  plannedOn?: IsoDate | null;
  /** Set when this movement is part of a loan. */
  loanId?: string | null;
  loanRole?: LoanRole | null;
}

export type LoanRole = 'taken' | 'repayment';

/** Key for a location/bucket pair in maps. */
export function pairKey(pair: Pair): string {
  return `${pair.locationId}|${pair.bucketId}`;
}
