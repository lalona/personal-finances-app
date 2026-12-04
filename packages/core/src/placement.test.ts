import { describe, expect, it } from 'vitest';
import {
  buildAccountOpeningBalance,
  buildAdjustment,
  buildAllocation,
  buildConversion,
  buildExpense,
  buildIncome,
  buildLoanDraw,
  buildPlacement,
  buildReversal,
  buildSpend,
  buildSubsectionOpeningBalance,
  buildTransfer,
  type CurrencyPools,
  type EntryDraft,
  LedgerError,
  validateEntry,
} from './ledger';
import {
  cardPaymentParts,
  copyShares,
  type KeptIn,
  placeEntry,
  placementLines,
  planShortfall,
  type Shares,
  shareOf,
  shareStatus,
  suggestedMoves,
  transferParts,
} from './placement';

const USD: CurrencyPools = { currency: 'USD', remainderId: 'spending', unassignedId: 'unassigned' };
const MAIN: Record<string, string> = {
  spending: 'checking',
  unassigned: 'checking',
  rent: 'checking',
  emergency: 'savings',
  vacation: 'savings',
};
const CURRENCY: Record<string, string> = {
  checking: 'USD',
  savings: 'USD',
  cash: 'USD',
  visa: 'USD',
  bbva: 'MXN',
};
const options = (prefer?: string) => ({
  mainOf: (id: string) => MAIN[id] ?? null,
  currencyOf: (id: string) => CURRENCY[id],
  prefer: prefer ?? null,
});

function sharesOf(rows: [string, string, number][]): Shares {
  const shares: Shares = new Map();
  for (const [sub, loc, cents] of rows) {
    if (!shares.has(sub)) shares.set(sub, new Map());
    shares.get(sub)?.set(loc, cents);
  }
  return shares;
}

/** Subsection lines as [subsection, held in, cents]. */
function held(entry: EntryDraft) {
  return entry.lines.filter((l) => l.subsectionId).map((l) => [l.subsectionId, l.heldLocationId, l.amountCents]);
}

describe('the location rule', () => {
  it('accepts the worked examples', () => {
    const shares: Shares = new Map();
    const income = placeEntry(
      buildIncome({
        occurredOn: '2026-11-30',
        pools: USD,
        incomeSourceId: 'pay',
        locationId: 'checking',
        amountCents: 125000,
      }),
      shares,
      options(),
    );
    expect(held(income)).toEqual([['spending', 'checking', 125000]]);
    const allocation = placeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        currency: 'USD',
        fromSubsectionId: 'spending',
        to: [{ subsectionId: 'emergency', amountCents: 6250 }],
      }),
      shares,
      options('checking'),
    );
    expect(held(allocation)).toEqual([
      ['spending', 'checking', -6250],
      ['emergency', 'checking', 6250],
    ]);
    const move = buildTransfer({
      occurredOn: '2026-11-30',
      currency: 'USD',
      fromLocationId: 'checking',
      toLocationId: 'savings',
      amountCents: 6250,
      parts: [{ subsectionId: 'emergency', amountCents: 6250 }],
    });
    expect(held(move)).toEqual([
      ['emergency', 'checking', -6250],
      ['emergency', 'savings', 6250],
    ]);
    const spend = placeEntry(
      buildSpend({ occurredOn: '2026-11-30', pools: USD, locationId: 'visa', amountCents: 2000 }),
      shares,
      options(),
    );
    expect(held(spend)).toEqual([['spending', 'visa', -2000]]);
    expect(shareOf(shares, 'spending', 'visa')).toBe(-2000);
  });

  it('refuses subsection lines that do not match their account', () => {
    const entry = buildSpend({ occurredOn: '2026-11-30', pools: USD, locationId: 'visa', amountCents: 2000 });
    const wrong = {
      ...entry,
      lines: entry.lines.map((l) => (l.subsectionId ? { ...l, heldLocationId: 'checking' } : l)),
    };
    expect(() => validateEntry(wrong)).toThrow(/does not balance in account/);
  });

  it('wants every subsection line held, or none', () => {
    const entry = buildAllocation({
      occurredOn: '2026-11-30',
      currency: 'USD',
      fromSubsectionId: 'spending',
      to: [{ subsectionId: 'rent', amountCents: 100 }],
    });
    const half = { ...entry, lines: entry.lines.map((l, i) => (i === 0 ? { ...l, heldLocationId: 'checking' } : l)) };
    expect(() => validateEntry(half)).toThrow(/every subsection line/);
    expect(() => validateEntry(entry)).not.toThrow();
  });

  it('keeps transfers from changing what a subsection holds', () => {
    expect(() =>
      buildTransfer({
        occurredOn: '2026-11-30',
        currency: 'USD',
        fromLocationId: 'checking',
        toLocationId: 'savings',
        amountCents: 100,
        parts: [{ subsectionId: 'emergency', amountCents: 60 }],
      }),
    ).toThrow(/must add up/);
    const t = buildTransfer({
      occurredOn: '2026-11-30',
      currency: 'USD',
      fromLocationId: 'checking',
      toLocationId: 'savings',
      amountCents: 100,
    });
    expect(t.lines).toHaveLength(2);
  });

  it('nets a placement to zero per subsection and per account', () => {
    expect(() =>
      buildPlacement({
        occurredOn: '2026-11-30',
        lines: [
          { subsectionId: 'emergency', heldLocationId: 'savings', currency: 'USD', amountCents: -60 },
          { subsectionId: 'emergency', heldLocationId: 'cash', currency: 'USD', amountCents: 60 },
        ],
      }),
    ).toThrow(/each account/);
    const swap = buildPlacement({
      occurredOn: '2026-11-30',
      lines: [
        { subsectionId: 'emergency', heldLocationId: 'savings', currency: 'USD', amountCents: -60 },
        { subsectionId: 'emergency', heldLocationId: 'cash', currency: 'USD', amountCents: 60 },
        { subsectionId: 'spending', heldLocationId: 'cash', currency: 'USD', amountCents: -60 },
        { subsectionId: 'spending', heldLocationId: 'savings', currency: 'USD', amountCents: 60 },
      ],
    });
    expect(swap.kind).toBe('placement');
  });
});

describe('which account each kind is held in', () => {
  it('income, adjustment and account opening: the account on the entry', () => {
    const shares: Shares = new Map();
    const opening = placeEntry(
      buildAccountOpeningBalance({ occurredOn: '2026-11-30', pools: USD, locationId: 'savings', amountCents: 50000 }),
      shares,
      options(),
    );
    expect(held(opening)).toEqual([['unassigned', 'savings', 50000]]);
    const adjustment = placeEntry(
      buildAdjustment({
        occurredOn: '2026-11-30',
        pools: USD,
        locationId: 'cash',
        differenceCents: -500,
        reconciliationId: 'r',
      }),
      shares,
      options(),
    );
    expect(held(adjustment)).toEqual([['spending', 'cash', -500]]);
  });

  it('expense paid from two accounts: split in order', () => {
    const entry = placeEntry(
      buildExpense({
        occurredOn: '2026-11-30',
        currency: 'USD',
        from: [
          { subsectionId: 'rent', amountCents: 100000 },
          { subsectionId: 'spending', amountCents: 20000 },
        ],
        paidWith: [
          { locationId: 'checking', amountCents: 90000 },
          { locationId: 'cash', amountCents: 30000 },
        ],
      }),
      new Map(),
      options(),
    );
    expect(held(entry)).toEqual([
      ['rent', 'checking', -90000],
      ['rent', 'cash', -10000],
      ['spending', 'cash', -20000],
    ]);
    expect(() => validateEntry(entry)).not.toThrow();
  });

  it('allocation: from the preferred account, then the largest other share', () => {
    const shares = sharesOf([
      ['spending', 'checking', 3000],
      ['spending', 'cash', 1000],
      ['spending', 'savings', 2000],
    ]);
    const entry = placeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        currency: 'USD',
        fromSubsectionId: 'spending',
        to: [
          { subsectionId: 'rent', amountCents: 2500 },
          { subsectionId: 'emergency', amountCents: 2000 },
        ],
      }),
      shares,
      options('checking'),
    );
    expect(held(entry)).toEqual([
      ['spending', 'checking', -3000],
      ['spending', 'savings', -1500],
      ['rent', 'checking', 2500],
      ['emergency', 'checking', 500],
      ['emergency', 'savings', 1500],
    ]);
    expect(shareOf(shares, 'spending', 'checking')).toBe(0);
    expect(shareOf(shares, 'emergency', 'savings')).toBe(1500);
  });

  it('takes what the shares cannot cover from the preferred account, below zero', () => {
    const shares = sharesOf([['spending', 'cash', 1000]]);
    const entry = placeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        currency: 'USD',
        fromSubsectionId: 'spending',
        to: [{ subsectionId: 'rent', amountCents: 3000 }],
      }),
      shares,
      options('checking'),
    );
    expect(held(entry)).toEqual([
      ['spending', 'cash', -1000],
      ['spending', 'checking', -2000],
      ['rent', 'cash', 1000],
      ['rent', 'checking', 2000],
    ]);
  });

  it("loan in one currency: the lender's largest share, the borrower in the same account", () => {
    const shares = sharesOf([
      ['emergency', 'savings', 100000],
      ['emergency', 'cash', 2000],
    ]);
    MAIN.emergency = 'cash';
    try {
      const entry = placeEntry(
        buildLoanDraw({
          occurredOn: '2026-11-30',
          loanId: 'loan',
          lenderCurrency: 'USD',
          lenders: [{ subsectionId: 'emergency', amountCents: 50000 }],
          borrower: { subsectionId: 'vacation', currency: 'USD' },
        }),
        shares,
        { ...options(), mainOf: () => null },
      );
      expect(held(entry)).toEqual([
        ['emergency', 'savings', -50000],
        ['vacation', 'savings', 50000],
      ]);
    } finally {
      MAIN.emergency = 'savings';
    }
  });

  it('subsection starting balance: from Unassigned, in the subsection main account first', () => {
    const shares = sharesOf([
      ['unassigned', 'checking', 200000],
      ['unassigned', 'savings', 100000],
    ]);
    const entry = placeEntry(
      buildSubsectionOpeningBalance({
        occurredOn: '2026-11-30',
        pools: USD,
        subsectionId: 'emergency',
        amountCents: 50000,
      }),
      shares,
      options('savings'),
    );
    expect(held(entry)).toEqual([
      ['unassigned', 'savings', -50000],
      ['emergency', 'savings', 50000],
    ]);
  });

  it('conversion: each side in its own account', () => {
    const entry = placeEntry(
      buildConversion({
        occurredOn: '2026-11-30',
        from: { subsectionId: 'unassigned', locationId: 'checking', currency: 'USD', amountCents: 10000 },
        to: { subsectionId: 'mxn-unassigned', locationId: 'bbva', currency: 'MXN', amountCents: 170000 },
      }),
      new Map(),
      options(),
    );
    expect(held(entry)).toEqual([
      ['unassigned', 'checking', -10000],
      ['mxn-unassigned', 'bbva', 170000],
    ]);
    expect(entry.lines.find((l) => l.subsectionId === 'mxn-unassigned')?.rateE8).toBe(17 * 1e8);
  });

  it('reversal of a placed entry: the same accounts; of an unplaced one: worked out again', () => {
    const shares = sharesOf([['spending', 'checking', 5000]]);
    const allocation = placeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        currency: 'USD',
        fromSubsectionId: 'spending',
        to: [{ subsectionId: 'emergency', amountCents: 1000 }],
      }),
      shares,
      options('checking'),
    );
    const reversal = placeEntry(buildReversal({ id: 'a', ...allocation }), shares, options());
    expect(held(reversal)).toEqual([
      ['spending', 'checking', 1000],
      ['emergency', 'checking', -1000],
    ]);
    const old = buildSpend({ occurredOn: '2026-11-01', pools: USD, locationId: 'cash', amountCents: 300 });
    const undone = placeEntry(buildReversal({ id: 'b', ...old }), shares, options());
    expect(held(undone)).toEqual([['spending', 'cash', 300]]);
  });

  it("undoing a transfer from before M8 moves spending money's share back", () => {
    const old = buildTransfer({
      occurredOn: '2026-11-01',
      currency: 'USD',
      fromLocationId: 'checking',
      toLocationId: 'visa',
      amountCents: 5000,
    });
    const undone = placeEntry(buildReversal({ id: 't', ...old }), new Map(), {
      ...options(),
      remainderOf: () => 'spending',
    });
    expect(held(undone)).toEqual([
      ['spending', 'checking', 5000],
      ['spending', 'visa', -5000],
    ]);
    expect(() => validateEntry(undone)).not.toThrow();
    expect(() => placeEntry(buildReversal({ id: 't', ...old }), new Map(), options())).toThrow(/whose money/);
  });

  it('leaves the shares alone for a placement that is already held', () => {
    const shares = sharesOf([['emergency', 'savings', 100]]);
    const before = copyShares(shares);
    const swap = buildPlacement({
      occurredOn: '2026-11-30',
      lines: [
        { subsectionId: 'emergency', heldLocationId: 'savings', currency: 'USD', amountCents: -100 },
        { subsectionId: 'emergency', heldLocationId: 'cash', currency: 'USD', amountCents: 100 },
        { subsectionId: 'spending', heldLocationId: 'cash', currency: 'USD', amountCents: -100 },
        { subsectionId: 'spending', heldLocationId: 'savings', currency: 'USD', amountCents: 100 },
      ],
    });
    expect(placeEntry(swap, shares, options())).toBe(swap);
    expect(shareOf(shares, 'emergency', 'cash')).toBe(100);
    expect(shareOf(before, 'emergency', 'cash')).toBe(0);
  });
});

describe('suggested moves', () => {
  const keptIn = (id: string): KeptIn => ({
    mainLocationId: MAIN[id] ?? null,
    otherLocationIds: id === 'emergency' ? ['cash'] : [],
  });

  it('moves new money to the main account, grouped per subsection', () => {
    const entry = placeEntry(
      buildAllocation({
        occurredOn: '2026-11-30',
        currency: 'USD',
        fromSubsectionId: 'spending',
        to: [
          { subsectionId: 'rent', amountCents: 40000 },
          { subsectionId: 'emergency', amountCents: 6250 },
          { subsectionId: 'vacation', amountCents: 9215 },
        ],
      }),
      sharesOf([['spending', 'checking', 125000]]),
      options('checking'),
    );
    expect(suggestedMoves(entry, keptIn)).toEqual([
      { subsectionId: 'emergency', fromLocationId: 'checking', toLocationId: 'savings', amountCents: 6250 },
      { subsectionId: 'vacation', fromLocationId: 'checking', toLocationId: 'savings', amountCents: 9215 },
    ]);
  });

  it('says where a share stands', () => {
    expect(shareStatus('savings', keptIn('emergency'))).toBe('main');
    expect(shareStatus('cash', keptIn('emergency'))).toBe('kept');
    expect(shareStatus('checking', keptIn('emergency'))).toBe('out_of_place');
  });
});

describe('the expense swap', () => {
  const shares = sharesOf([
    ['emergency', 'savings', 100000],
    ['emergency', 'cash', 2000],
    ['spending', 'cash', 18000],
    ['rent', 'cash', 0],
  ]);

  it('takes the rest from the largest other share, and spending money stands in', () => {
    const plan = planShortfall({
      subsectionId: 'emergency',
      currency: 'USD',
      locationId: 'cash',
      amountCents: 8000,
      shares,
      remainderId: 'spending',
    });
    expect(plan?.heldCents).toBe(2000);
    expect(plan?.takeFrom).toEqual([{ locationId: 'savings', cents: 6000 }]);
    expect(plan?.swapWith).toEqual([{ subsectionId: 'spending', locationId: 'savings', cents: 6000 }]);
    expect(plan?.moves).toEqual([
      { subsectionId: 'spending', fromLocationId: 'savings', toLocationId: 'cash', amountCents: 6000 },
    ]);
    const swap = buildPlacement({ occurredOn: '2026-11-30', lines: plan?.lines ?? [] });
    expect(held(swap)).toEqual([
      ['emergency', 'savings', -6000],
      ['emergency', 'cash', 6000],
      ['spending', 'cash', -6000],
      ['spending', 'savings', 6000],
    ]);
  });

  it('needs no swap when the share covers it, or there is nothing elsewhere', () => {
    expect(
      planShortfall({
        subsectionId: 'emergency',
        currency: 'USD',
        locationId: 'cash',
        amountCents: 2000,
        shares,
        remainderId: 'spending',
      }),
    ).toBeNull();
    expect(
      planShortfall({
        subsectionId: 'rent',
        currency: 'USD',
        locationId: 'cash',
        amountCents: 5000,
        shares,
        remainderId: 'spending',
      }),
    ).toBeNull();
  });

  it("can't be saved when the account itself doesn't hold enough", () => {
    expect(() =>
      planShortfall({
        subsectionId: 'emergency',
        currency: 'USD',
        locationId: 'cash',
        amountCents: 30000,
        shares,
        remainderId: 'spending',
      }),
    ).toThrow(LedgerError);
  });
});

describe('whose money moves', () => {
  it('pays a card: oldest debt first, up to the amount', () => {
    const debts = [
      { subsectionId: 'subscriptions', owedCents: 2000, since: '2026-11-20' },
      { subsectionId: 'spending', owedCents: 6540, since: '2026-11-10' },
    ];
    expect(cardPaymentParts(debts, 8540)).toEqual([
      { subsectionId: 'spending', amountCents: 6540 },
      { subsectionId: 'subscriptions', amountCents: 2000 },
    ]);
    expect(cardPaymentParts(debts, 7000)).toEqual([
      { subsectionId: 'spending', amountCents: 6540 },
      { subsectionId: 'subscriptions', amountCents: 460 },
    ]);
  });

  it('otherwise: money that belongs in the to account, then spending money', () => {
    expect(
      transferParts({
        amountCents: 20000,
        fromShares: [
          { subsectionId: 'rent', cents: 160000, mainLocationId: 'checking' },
          { subsectionId: 'emergency', cents: 6250, mainLocationId: 'savings' },
          { subsectionId: 'spending', cents: 11500, mainLocationId: 'checking' },
        ],
        toLocationId: 'savings',
        remainderId: 'spending',
      }),
    ).toEqual([
      { subsectionId: 'emergency', amountCents: 6250 },
      { subsectionId: 'spending', amountCents: 11500 },
    ]);
  });
});

describe('the one-time placement', () => {
  it('moves unplaced money into accounts', () => {
    const lines = placementLines({
      currency: 'USD',
      current: new Map([
        ['emergency', new Map<string | null, number>([[null, 108250]])],
        ['spending', new Map<string | null, number>([[null, 22960]])],
      ]),
      target: new Map([
        [
          'emergency',
          new Map([
            ['savings', 100000],
            ['cash', 2000],
            ['checking', 6250],
          ]),
        ],
        [
          'spending',
          new Map([
            ['checking', 11500],
            ['cash', 18000],
            ['visa', -6540],
          ]),
        ],
      ]),
    });
    const entry = buildPlacement({ occurredOn: '2026-12-03', lines });
    expect(held(entry)).toEqual([
      ['emergency', null, -108250],
      ['emergency', 'savings', 100000],
      ['emergency', 'cash', 2000],
      ['emergency', 'checking', 6250],
      ['spending', null, -22960],
      ['spending', 'checking', 11500],
      ['spending', 'cash', 18000],
      ['spending', 'visa', -6540],
    ]);
  });

  it('refuses a split that does not add up to the balance', () => {
    expect(() =>
      placementLines({
        currency: 'USD',
        current: new Map([['emergency', new Map<string | null, number>([[null, 1000]])]]),
        target: new Map([['emergency', new Map([['savings', 900]])]]),
      }),
    ).toThrow(/add up/);
  });

  it('fixing the split later is an ordinary swap', () => {
    const lines = placementLines({
      currency: 'USD',
      current: new Map([
        ['emergency', new Map<string | null, number>([['checking', 6250]])],
        ['spending', new Map<string | null, number>([['savings', 6250]])],
      ]),
      target: new Map([
        ['emergency', new Map([['savings', 6250]])],
        ['spending', new Map([['checking', 6250]])],
      ]),
    });
    expect(() => buildPlacement({ occurredOn: '2026-12-03', lines })).not.toThrow();
  });
});
