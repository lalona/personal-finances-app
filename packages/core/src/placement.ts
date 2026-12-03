/**
 * Where the money sits (plan/money-locations.md). Each subsection's money is split into
 * **shares**, one per account it is held in. These functions decide which account each line of a
 * new entry is held in, and work out the suggested moves, the expense swap, the card-payment
 * pre-fill and the one-time placement. They never touch a database.
 */
import { type EntryDraft, LedgerError, type LineDraft, type PlacementLine } from './ledger';
import { splitByWeights } from './money';

/** Share balances: subsection ID → account ID → cents. Missing = zero. */
export type Shares = Map<string, Map<string, number>>;

export function shareOf(shares: Shares, subsectionId: string, locationId: string): number {
  return shares.get(subsectionId)?.get(locationId) ?? 0;
}

/** Adds cents to a share, in place. */
export function addToShare(shares: Shares, subsectionId: string, locationId: string, cents: number): void {
  let bySub = shares.get(subsectionId);
  if (!bySub) {
    bySub = new Map();
    shares.set(subsectionId, bySub);
  }
  bySub.set(locationId, (bySub.get(locationId) ?? 0) + cents);
}

export function copyShares(shares: Shares): Shares {
  return new Map([...shares].map(([sub, byLoc]) => [sub, new Map(byLoc)]));
}

export interface PlaceOptions {
  /** A subsection's main account, or null when it has none (no account in its currency). */
  mainOf: (subsectionId: string) => string | null;
  /** An account's currency, or undefined when unknown. */
  currencyOf: (locationId: string) => string | undefined;
  /**
   * Where money taken out of a subsection should come from first, when the entry has no
   * location lines (an allocation from spending money: the account the income landed in).
   */
  prefer?: string | null;
  /**
   * A currency's spending money. Money that moves between accounts without saying whose it is
   * (undoing a transfer from before M8) is spending money's.
   */
  remainderOf?: (currency: string) => string | undefined;
}

/**
 * Fills in `heldLocationId` on every subsection line of an entry that doesn't have one, and
 * applies the entry to `shares` (in place). Lines already held stay as they are.
 *
 * - In a currency with location lines, subsection lines are held in those accounts: the one
 *   account, or split across them in order (a bill paid from two accounts).
 * - In a currency without location lines (allocations, loans in one currency, a subsection's
 *   starting balance), each line taking money out draws from the subsection's shares: the
 *   preferred account first (else its main account), then its other shares, largest first.
 *   What its shares can't cover comes from the preferred (or main) account, which goes below
 *   zero. Lines putting money in are held in the accounts the money was taken from, in order.
 */
export function placeEntry(entry: EntryDraft, shares: Shares, options: PlaceOptions): EntryDraft {
  if (entry.kind === 'placement') {
    if (entry.lines.some((l) => l.heldLocationId === undefined)) {
      throw new LedgerError('A placement says where each line is held');
    }
    for (const line of entry.lines) {
      if (line.subsectionId && line.heldLocationId)
        addToShare(shares, line.subsectionId, line.heldLocationId, line.amountCents);
    }
    return entry;
  }
  const currencies = [...new Set(entry.lines.map((l) => l.currency))];
  const placed: LineDraft[] = [];
  for (const currency of currencies) {
    const lines = entry.lines.filter((l) => l.currency === currency);
    placed.push(...placeCurrency(lines, shares, options));
  }
  for (const line of placed) {
    if (line.subsectionId && line.heldLocationId)
      addToShare(shares, line.subsectionId, line.heldLocationId, line.amountCents);
  }
  return { ...entry, lines: placed };
}

function placeCurrency(lines: readonly LineDraft[], shares: Shares, options: PlaceOptions): LineDraft[] {
  const locLines = lines.filter((l) => l.locationId !== null);
  const done = lines.filter((l) => l.subsectionId !== null && l.heldLocationId != null);
  const open = lines.filter((l) => l.subsectionId !== null && l.heldLocationId == null);
  if (open.length === 0 && locLines.length === 0) return [...lines];

  if (locLines.length > 0) {
    // What each account still needs from subsection lines, in the order the accounts appear.
    const remaining = new Map<string, number>();
    for (const l of locLines)
      remaining.set(l.locationId as string, (remaining.get(l.locationId as string) ?? 0) + l.amountCents);
    for (const l of done)
      remaining.set(l.heldLocationId as string, (remaining.get(l.heldLocationId as string) ?? 0) - l.amountCents);
    const replaced = new Map<LineDraft, LineDraft[]>();
    for (const line of open) {
      const pieces: { locationId: string; cents: number }[] = [];
      let left = line.amountCents;
      for (const [locationId, need] of remaining) {
        if (left === 0) break;
        if (Math.sign(need) !== Math.sign(left)) continue;
        const take = Math.sign(left) * Math.min(Math.abs(need), Math.abs(left));
        pieces.push({ locationId, cents: take });
        remaining.set(locationId, need - take);
        left -= take;
      }
      if (left !== 0) throw new LedgerError('The subsection lines do not fit the accounts in this entry');
      replaced.set(line, splitLine(line, pieces));
    }
    const out = lines.flatMap((l) => replaced.get(l) ?? [l]);
    const residue = [...remaining].filter(([, cents]) => cents !== 0);
    if (residue.length > 0) {
      const remainderId = options.remainderOf?.(lines[0]?.currency ?? '');
      if (!remainderId || residue.reduce((sum, [, c]) => sum + c, 0) !== 0) {
        throw new LedgerError('Say whose money moves between these accounts');
      }
      const template = locLines[0] as LineDraft;
      for (const [locationId, cents] of residue) {
        out.push({
          subsectionId: remainderId,
          locationId: null,
          currency: template.currency,
          amountCents: cents,
          origAmountCents: null,
          origCurrency: null,
          rateE8: null,
          heldLocationId: locationId,
        });
      }
    }
    return out;
  }

  // No location lines: money taken out of a subsection is put back in the same accounts.
  const chunks: { locationId: string; cents: number }[] = [];
  const replaced = new Map<LineDraft, LineDraft[]>();
  const working = copyShares(shares);
  for (const line of open.filter((l) => l.amountCents < 0)) {
    const sub = line.subsectionId as string;
    const pieces = draw(sub, -line.amountCents, working, line.currency, options);
    for (const p of pieces) {
      addToShare(working, sub, p.locationId, -p.cents);
      chunks.push({ ...p });
    }
    replaced.set(
      line,
      splitLine(
        line,
        pieces.map((p) => ({ locationId: p.locationId, cents: -p.cents })),
      ),
    );
  }
  // Lines already held that take money out also free it up in their accounts.
  for (const l of done)
    if (l.amountCents < 0) chunks.push({ locationId: l.heldLocationId as string, cents: -l.amountCents });
  for (const l of done) if (l.amountCents > 0) consume(chunks, l.heldLocationId as string, l.amountCents);
  for (const line of open.filter((l) => l.amountCents > 0)) {
    const pieces: { locationId: string; cents: number }[] = [];
    let left = line.amountCents;
    for (const chunk of chunks) {
      if (left === 0) break;
      if (chunk.cents <= 0) continue;
      const take = Math.min(chunk.cents, left);
      pieces.push({ locationId: chunk.locationId, cents: take });
      chunk.cents -= take;
      left -= take;
    }
    if (left !== 0) throw new LedgerError('The money put in does not match the money taken out');
    replaced.set(line, splitLine(line, pieces));
  }
  return lines.flatMap((l) => replaced.get(l) ?? [l]);
}

function consume(chunks: { locationId: string; cents: number }[], locationId: string, cents: number): void {
  let left = cents;
  for (const chunk of chunks) {
    if (left === 0) return;
    if (chunk.locationId !== locationId || chunk.cents <= 0) continue;
    const take = Math.min(chunk.cents, left);
    chunk.cents -= take;
    left -= take;
  }
  if (left !== 0) throw new LedgerError('The money put in does not match the money taken out');
}

/** Which accounts `cents` of a subsection's money comes from, as positive pieces. */
function draw(
  subsectionId: string,
  cents: number,
  shares: Shares,
  currency: string,
  options: PlaceOptions,
): { locationId: string; cents: number }[] {
  const prefer =
    options.prefer && options.currencyOf(options.prefer) === currency ? options.prefer : options.mainOf(subsectionId);
  const own = [...(shares.get(subsectionId) ?? new Map<string, number>())]
    .filter(([locationId, amount]) => amount > 0 && locationId !== prefer)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const order: [string, number][] = [];
  if (prefer) order.push([prefer, Math.max(0, shareOf(shares, subsectionId, prefer))]);
  order.push(...own);
  const pieces: { locationId: string; cents: number }[] = [];
  let left = cents;
  for (const [locationId, available] of order) {
    if (left === 0) break;
    const take = Math.min(available, left);
    if (take > 0) {
      pieces.push({ locationId, cents: take });
      left -= take;
    }
  }
  if (left > 0) {
    const fallback = prefer ?? order[0]?.[0];
    if (!fallback) throw new LedgerError(`There is no ${currency} account to hold this money in`);
    const same = pieces.find((p) => p.locationId === fallback);
    if (same) same.cents += left;
    else pieces.push({ locationId: fallback, cents: left });
  }
  return pieces;
}

/** Splits a line across accounts. An original amount (another currency) is split in proportion. */
function splitLine(line: LineDraft, pieces: readonly { locationId: string; cents: number }[]): LineDraft[] {
  if (pieces.length === 1) return [{ ...line, heldLocationId: (pieces[0] as { locationId: string }).locationId }];
  const origs =
    line.origAmountCents === null
      ? pieces.map(() => null)
      : splitByWeights(
          Math.abs(line.origAmountCents),
          pieces.map((p) => Math.abs(p.cents)),
        ).map((o) => Math.sign(line.origAmountCents as number) * o);
  return pieces.map((p, i) => ({
    ...line,
    amountCents: p.cents,
    origAmountCents: origs[i] ?? null,
    heldLocationId: p.locationId,
  }));
}

// ---------------------------------------------------------------------------
// Suggested moves

/** Where a subsection keeps its money: its main account and the other accounts it may use. */
export interface KeptIn {
  mainLocationId: string | null;
  otherLocationIds: readonly string[];
}

export interface SuggestedMove {
  subsectionId: string;
  fromLocationId: string;
  toLocationId: string;
  amountCents: number;
}

/**
 * After an allocation: each subsection whose new money is held in an account that is neither
 * its main account nor one of its other accounts gets a move to its main account.
 */
export function suggestedMoves(entry: EntryDraft, keptIn: (subsectionId: string) => KeptIn): SuggestedMove[] {
  const moves: SuggestedMove[] = [];
  for (const line of entry.lines) {
    if (!line.subsectionId || !line.heldLocationId || line.amountCents <= 0) continue;
    const { mainLocationId, otherLocationIds } = keptIn(line.subsectionId);
    if (!mainLocationId || line.heldLocationId === mainLocationId) continue;
    if (otherLocationIds.includes(line.heldLocationId)) continue;
    const same = moves.find((m) => m.subsectionId === line.subsectionId && m.fromLocationId === line.heldLocationId);
    if (same) same.amountCents += line.amountCents;
    else {
      moves.push({
        subsectionId: line.subsectionId,
        fromLocationId: line.heldLocationId,
        toLocationId: mainLocationId,
        amountCents: line.amountCents,
      });
    }
  }
  return moves;
}

/** How a share relates to where its subsection keeps money. */
export type ShareStatus = 'main' | 'kept' | 'out_of_place';

export function shareStatus(locationId: string, keptIn: KeptIn): ShareStatus {
  if (locationId === keptIn.mainLocationId) return 'main';
  if (keptIn.otherLocationIds.includes(locationId)) return 'kept';
  return 'out_of_place';
}

// ---------------------------------------------------------------------------
// Paying from an account where the subsection has too little

export interface ShortfallPlan {
  /** How much of the amount the subsection has in the paying account (zero or more). */
  heldCents: number;
  /** What it takes from its money in other accounts, largest first. */
  takeFrom: { locationId: string; cents: number }[];
  /** Whose money in the paying account was used instead, and now counts as being in the other account. */
  swapWith: { subsectionId: string; locationId: string; cents: number }[];
  /** The swap: subsection lines only. */
  lines: PlacementLine[];
  /** Moves that put the physical money back where it is now counted. */
  moves: SuggestedMove[];
}

/**
 * Paying `amountCents` for a subsection from an account (not a credit card) where its share is
 * smaller. Returns null when there is nothing to swap: the share covers it, or the subsection has
 * no money in other accounts (then the share just goes below zero, as an overspend does).
 *
 * The swap takes the rest from the subsection's other shares, largest first, and counts the
 * same amount of another subsection's money in the paying account (spending money's first, then
 * the largest other share) as being in those accounts instead. Throws when no other money in the
 * paying account can stand in: the account doesn't hold enough to pay.
 */
export function planShortfall(input: {
  subsectionId: string;
  currency: string;
  locationId: string;
  amountCents: number;
  shares: Shares;
  remainderId: string;
}): ShortfallPlan | null {
  const { subsectionId, locationId, shares, currency } = input;
  const held = Math.max(0, shareOf(shares, subsectionId, locationId));
  const short = input.amountCents - held;
  if (short <= 0) return null;
  const others = [...(shares.get(subsectionId) ?? new Map<string, number>())]
    .filter(([loc, cents]) => loc !== locationId && cents > 0)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const available = others.reduce((s, [, c]) => s + c, 0);
  const swap = Math.min(short, available);
  if (swap === 0) return null;

  const takeFrom: { locationId: string; cents: number }[] = [];
  let left = swap;
  for (const [loc, cents] of others) {
    if (left === 0) break;
    const take = Math.min(cents, left);
    takeFrom.push({ locationId: loc, cents: take });
    left -= take;
  }

  const standIns = [...shares]
    .filter(([sub]) => sub !== subsectionId)
    .map(([sub, byLoc]) => ({ subsectionId: sub, cents: byLoc.get(locationId) ?? 0 }))
    .filter((s) => s.cents > 0)
    .sort((a, b) => {
      if (a.subsectionId === input.remainderId) return -1;
      if (b.subsectionId === input.remainderId) return 1;
      return b.cents - a.cents || (a.subsectionId < b.subsectionId ? -1 : 1);
    });
  if (standIns.reduce((s, x) => s + x.cents, 0) < swap) {
    throw new LedgerError("This account doesn't hold enough to pay this. Count it, or pay from another account.");
  }

  // Pair each piece taken from another account with stand-in money in the paying account.
  const swapWith: ShortfallPlan['swapWith'] = [];
  const lines: PlacementLine[] = [];
  const moves: SuggestedMove[] = [];
  const queue = standIns.map((s) => ({ ...s }));
  for (const piece of takeFrom) {
    lines.push({ subsectionId, heldLocationId: piece.locationId, currency, amountCents: -piece.cents });
    lines.push({ subsectionId, heldLocationId: locationId, currency, amountCents: piece.cents });
    let need = piece.cents;
    for (const standIn of queue) {
      if (need === 0) break;
      if (standIn.cents <= 0) continue;
      const take = Math.min(standIn.cents, need);
      standIn.cents -= take;
      need -= take;
      lines.push({ subsectionId: standIn.subsectionId, heldLocationId: locationId, currency, amountCents: -take });
      lines.push({ subsectionId: standIn.subsectionId, heldLocationId: piece.locationId, currency, amountCents: take });
      swapWith.push({ subsectionId: standIn.subsectionId, locationId: piece.locationId, cents: take });
      moves.push({
        subsectionId: standIn.subsectionId,
        fromLocationId: piece.locationId,
        toLocationId: locationId,
        amountCents: take,
      });
    }
  }
  return { heldCents: held, takeFrom, swapWith, lines: mergePlacement(lines), moves };
}

/** Adds up placement lines on the same subsection and account, dropping zeros. */
export function mergePlacement(lines: readonly PlacementLine[]): PlacementLine[] {
  const merged = new Map<string, PlacementLine>();
  for (const l of lines) {
    const key = `${l.subsectionId}|${l.heldLocationId}`;
    const prev = merged.get(key);
    if (prev) prev.amountCents += l.amountCents;
    else merged.set(key, { ...l });
  }
  return [...merged.values()].filter((l) => l.amountCents !== 0);
}

// ---------------------------------------------------------------------------
// Moving money: whose money moves

export interface CardDebt {
  subsectionId: string;
  /** Positive: what the subsection owes on the card. */
  owedCents: number;
  /** When the debt started (the oldest charge still owed); for ordering. */
  since: string;
}

/**
 * Paying a card: what each subsection owes on it, oldest debt first, up to the amount paid.
 * Anything left over is not assigned (the user picks whose money it is).
 */
export function cardPaymentParts(
  debts: readonly CardDebt[],
  amountCents: number,
): { subsectionId: string; amountCents: number }[] {
  const sorted = [...debts]
    .filter((d) => d.owedCents > 0)
    .sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : a.subsectionId < b.subsectionId ? -1 : 1));
  const parts: { subsectionId: string; amountCents: number }[] = [];
  let left = amountCents;
  for (const d of sorted) {
    if (left <= 0) break;
    const take = Math.min(d.owedCents, left);
    parts.push({ subsectionId: d.subsectionId, amountCents: take });
    left -= take;
  }
  return parts;
}

/**
 * Moving between two accounts that aren't a card payment: first the from account's money whose
 * main account is the to account, then spending money's money in the from account, up to the amount.
 */
export function transferParts(input: {
  amountCents: number;
  /** Positive shares in the from account. */
  fromShares: readonly { subsectionId: string; cents: number; mainLocationId: string | null }[];
  toLocationId: string;
  remainderId: string;
}): { subsectionId: string; amountCents: number }[] {
  const parts: { subsectionId: string; amountCents: number }[] = [];
  let left = input.amountCents;
  const take = (subsectionId: string, available: number) => {
    const cents = Math.min(available, left);
    if (cents <= 0) return;
    const same = parts.find((p) => p.subsectionId === subsectionId);
    if (same) same.amountCents += cents;
    else parts.push({ subsectionId, amountCents: cents });
    left -= cents;
  };
  for (const s of input.fromShares) {
    if (s.mainLocationId === input.toLocationId && s.subsectionId !== input.remainderId) take(s.subsectionId, s.cents);
  }
  const spending = input.fromShares.find((s) => s.subsectionId === input.remainderId);
  if (spending) take(spending.subsectionId, spending.cents);
  return parts;
}

// ---------------------------------------------------------------------------
// Placing money by hand (Where is your money?, Fix the split)

/**
 * The placement that turns the current shares into the target split. `current` may include
 * money not placed yet (account NULL). Returns the lines; the caller checks that every account's
 * placed total matches its balance.
 */
export function placementLines(input: {
  currency: string;
  /** subsection → account (or null) → cents. */
  current: ReadonlyMap<string, ReadonlyMap<string | null, number>>;
  /** subsection → account → cents. A subsection missing here keeps its current split. */
  target: ReadonlyMap<string, ReadonlyMap<string, number>>;
}): PlacementLine[] {
  const lines: PlacementLine[] = [];
  for (const [subsectionId, split] of input.target) {
    const now = input.current.get(subsectionId) ?? new Map<string | null, number>();
    const total = [...now.values()].reduce((s, c) => s + c, 0);
    const targetTotal = [...split.values()].reduce((s, c) => s + c, 0);
    if (total !== targetTotal) {
      throw new LedgerError(`The split must add up to the subsection's balance (${targetTotal} vs ${total})`);
    }
    for (const loc of new Set<string | null>([...now.keys(), ...split.keys()])) {
      const diff = (loc === null ? 0 : (split.get(loc) ?? 0)) - (now.get(loc) ?? 0);
      if (diff !== 0) lines.push({ subsectionId, heldLocationId: loc, currency: input.currency, amountCents: diff });
    }
  }
  return lines;
}
