import { describe, expect, it } from 'vitest';
import {
  buildAccountOpeningBalance,
  buildAdjustment,
  buildAllocation,
  buildConversion,
  buildExpense,
  buildIncome,
  buildLoanDraw,
  buildLoanRepayment,
  buildReversal,
  buildSpend,
  buildSubsectionMove,
  buildSubsectionOpeningBalance,
  buildTransfer,
  type CurrencyPools,
  type EntryDraft,
  LedgerError,
  type LineDraft,
  locationLine,
  subsectionLine,
  validateEntry,
} from './ledger';
import { convert, convertInverse, rateE8 } from './rate';

const USD: CurrencyPools = { currency: 'USD', remainderId: 'usd-spending', unassignedId: 'usd-unassigned' };

/** Lines as compact tuples: [subsection or location id, currency, cents]. */
function brief(entry: EntryDraft) {
  return entry.lines.map((l) => [l.subsectionId ?? l.locationId, l.currency, l.amountCents]);
}

function base(lines: LineDraft[], kind: EntryDraft['kind'] = 'allocation'): EntryDraft {
  return {
    kind,
    occurredOn: '2026-11-30',
    planningDate: null,
    incomeSourceId: null,
    parentEntryId: null,
    lineItemId: null,
    loanId: null,
    reconciliationId: null,
    reversesEntryId: null,
    spendingCategoryId: null,
    note: null,
    lines,
  };
}

describe('worked example 1: weekly paycheck, log and allocate', () => {
  const income = buildIncome({
    occurredOn: '2026-11-30',
    pools: USD,
    incomeSourceId: 'paycheck',
    locationId: 'checking',
    amountCents: 125000,
  });

  it('lands in spending money and Checking', () => {
    expect(income.kind).toBe('income');
    expect(income.planningDate).toBe('2026-11-30');
    expect(brief(income)).toEqual([
      ['usd-spending', 'USD', 125000],
      ['checking', 'USD', 125000],
    ]);
  });

  it('allocates to the subsections the paycheck funds', () => {
    const allocation = buildAllocation({
      occurredOn: '2026-11-30',
      planningDate: '2026-11-30',
      parentEntryId: 'income-1',
      currency: 'USD',
      fromSubsectionId: 'usd-spending',
      to: [
        { subsectionId: 'rent', amountCents: 40000 },
        { subsectionId: 'electricity', amountCents: 3750 },
        { subsectionId: 'emergency', amountCents: 6250 },
      ],
    });
    expect(allocation.parentEntryId).toBe('income-1');
    expect(brief(allocation)).toEqual([
      ['usd-spending', 'USD', -50000],
      ['rent', 'USD', 40000],
      ['electricity', 'USD', 3750],
      ['emergency', 'USD', 6250],
    ]);
    // $750 is left as spending money.
    const spending = [...income.lines, ...allocation.lines]
      .filter((l) => l.subsectionId === 'usd-spending')
      .reduce((sum, l) => sum + l.amountCents, 0);
    expect(spending).toBe(75000);
  });
});

describe('worked example 2: tenant pays early', () => {
  it('keeps the received date and the planning date apart', () => {
    const income = buildIncome({
      occurredOn: '2026-11-20',
      planningDate: '2026-12-01',
      pools: USD,
      incomeSourceId: 'rent-income',
      locationId: 'checking',
      amountCents: 300000,
    });
    expect(income.occurredOn).toBe('2026-11-20');
    expect(income.planningDate).toBe('2026-12-01');
  });
});

describe('worked example 3: variable bill', () => {
  it('pays the actual amount from the subsection and Checking', () => {
    const expense = buildExpense({
      occurredOn: '2026-12-05',
      currency: 'USD',
      lineItemId: 'electricity-bill',
      from: [{ subsectionId: 'electricity', amountCents: 17000 }],
      paidWith: [{ locationId: 'checking', amountCents: 17000 }],
    });
    expect(expense.lineItemId).toBe('electricity-bill');
    expect(brief(expense)).toEqual([
      ['electricity', 'USD', -17000],
      ['checking', 'USD', -17000],
    ]);
  });
});

describe('worked example 4: cross-currency self-loan', () => {
  const received = convertInverse(1_000_000, 'USD', 'MXN', rateE8(1_725_000_000));
  const draw = buildLoanDraw({
    occurredOn: '2026-12-02',
    loanId: 'car-loan',
    lenderCurrency: 'MXN',
    lenders: [{ subsectionId: 'mxn-emergency', amountCents: 1_000_000 }],
    borrower: { subsectionId: 'car-repair', currency: 'USD' },
    conversion: { fromLocationId: 'mxn-bank', toLocationId: 'checking', receivedCents: received },
  });

  it('draws MXN 10,000 and receives $579.71', () => {
    expect(received).toBe(57971);
    expect(draw.loanId).toBe('car-loan');
    expect(brief(draw)).toEqual([
      ['mxn-emergency', 'MXN', -1_000_000],
      ['mxn-bank', 'MXN', -1_000_000],
      ['car-repair', 'USD', 57971],
      ['checking', 'USD', 57971],
    ]);
    const carRepair = draw.lines[2] as LineDraft;
    expect(carRepair.origAmountCents).toBe(1_000_000);
    expect(carRepair.origCurrency).toBe('MXN');
    // USD per MXN, × 10⁸ (≈ 1 / 17.25).
    expect(carRepair.rateE8).toBe(5_797_100);
  });

  it('repays $300 at 18.10, which returns MXN 5,430 to the lender', () => {
    const back = convert(30000, 'USD', 'MXN', rateE8(1_810_000_000));
    expect(back).toBe(543000);
    const repayment = buildLoanRepayment({
      occurredOn: '2027-01-04',
      loanId: 'car-loan',
      payer: { subsectionId: 'car-repair', currency: 'USD', amountCents: 30000 },
      lenderCurrency: 'MXN',
      lenders: [{ subsectionId: 'mxn-emergency', amountCents: back }],
      conversion: { fromLocationId: 'checking', toLocationId: 'mxn-bank' },
    });
    expect(brief(repayment)).toEqual([
      ['car-repair', 'USD', -30000],
      ['checking', 'USD', -30000],
      ['mxn-emergency', 'MXN', 543000],
      ['mxn-bank', 'MXN', 543000],
    ]);
    expect(repayment.lines[2]?.rateE8).toBe(1_810_000_000);
    // Balance in the lender currency: 10,000 − 5,430 = MXN 4,570.00
    expect(1_000_000 - back).toBe(457000);
  });
});

describe('worked example 5: reconciliation gap', () => {
  it('writes the gap to spending money and Cash', () => {
    const adjustment = buildAdjustment({
      occurredOn: '2026-12-05',
      pools: USD,
      locationId: 'cash',
      differenceCents: 7200 - 20000,
      reconciliationId: 'count-1',
    });
    expect(brief(adjustment)).toEqual([
      ['usd-spending', 'USD', -12800],
      ['cash', 'USD', -12800],
    ]);
  });

  it('M14: a correction writes the gap to the Corrections pool instead', () => {
    const correction = buildAdjustment({
      occurredOn: '2026-12-05',
      pools: USD,
      locationId: 'cash',
      differenceCents: -139500,
      reconciliationId: 'count-2',
      subsectionId: 'usd-corrections',
      note: 'Starting balance was rounded',
    });
    expect(brief(correction)).toEqual([
      ['usd-corrections', 'USD', -139500],
      ['cash', 'USD', -139500],
    ]);
    expect(correction.note).toBe('Starting balance was rounded');
  });
});

describe('entry kinds', () => {
  it('income without a source is an unexpected inflow into Unassigned', () => {
    const income = buildIncome({ occurredOn: '2026-12-03', pools: USD, locationId: 'checking', amountCents: 12000 });
    expect(income.incomeSourceId).toBeNull();
    expect(income.planningDate).toBeNull();
    expect(brief(income)).toEqual([
      ['usd-unassigned', 'USD', 12000],
      ['checking', 'USD', 12000],
    ]);
  });

  it('allocation closes a week: leftover from spending money to a goal', () => {
    const close = buildAllocation({
      occurredOn: '2026-12-07',
      currency: 'USD',
      fromSubsectionId: 'usd-spending',
      to: [{ subsectionId: 'vacation', amountCents: 8500 }],
    });
    expect(brief(close)).toEqual([
      ['usd-spending', 'USD', -8500],
      ['vacation', 'USD', 8500],
    ]);
  });

  it('allocation leaves out zero amounts and rejects bad ones', () => {
    const allocation = buildAllocation({
      occurredOn: '2026-12-07',
      currency: 'USD',
      fromSubsectionId: 'usd-unassigned',
      to: [
        { subsectionId: 'usd-spending', amountCents: 12000 },
        { subsectionId: 'vacation', amountCents: 0 },
      ],
    });
    expect(allocation.lines).toHaveLength(2);
    const bad = (to: { subsectionId: string; amountCents: number }[]) => () =>
      buildAllocation({ occurredOn: '2026-12-07', currency: 'USD', fromSubsectionId: 'usd-spending', to });
    expect(bad([{ subsectionId: 'rent', amountCents: -1 }])).toThrow(LedgerError);
    expect(bad([{ subsectionId: 'rent', amountCents: 0 }])).toThrow(/at least one/);
    expect(bad([{ subsectionId: 'usd-spending', amountCents: 5 }])).toThrow(/comes from/);
    expect(
      bad([
        { subsectionId: 'rent', amountCents: 1 },
        { subsectionId: 'rent', amountCents: 2 },
      ]),
    ).toThrow(/more than once/);
  });

  it('a spend comes out of spending money with an optional category', () => {
    const spend = buildSpend({
      occurredOn: '2026-12-02',
      pools: USD,
      locationId: 'visa',
      amountCents: 4520,
      spendingCategoryId: 'groceries',
      note: 'Costco',
    });
    expect(spend.kind).toBe('expense');
    expect(spend.spendingCategoryId).toBe('groceries');
    expect(spend.note).toBe('Costco');
    expect(brief(spend)).toEqual([
      ['usd-spending', 'USD', -4520],
      ['visa', 'USD', -4520],
    ]);
  });

  it('split funding: one expense with a line per paying subsection and location', () => {
    const mortgage = buildExpense({
      occurredOn: '2026-12-01',
      currency: 'USD',
      from: [
        { subsectionId: 'mortgage-rental', amountCents: 40000 },
        { subsectionId: 'mortgage-salary', amountCents: 60000 },
      ],
      paidWith: [
        { locationId: 'checking', amountCents: 70000 },
        { locationId: 'savings', amountCents: 30000 },
      ],
    });
    expect(brief(mortgage)).toEqual([
      ['mortgage-rental', 'USD', -40000],
      ['mortgage-salary', 'USD', -60000],
      ['checking', 'USD', -70000],
      ['savings', 'USD', -30000],
    ]);
  });

  it('an expense charged in another currency keeps the original amount and the implied rate', () => {
    // MXN 349.00 charged as $19.34
    const netflix = buildExpense({
      occurredOn: '2026-12-10',
      currency: 'USD',
      from: [{ subsectionId: 'subscriptions', amountCents: 1934 }],
      paidWith: [{ locationId: 'visa', amountCents: 1934 }],
      original: { amountCents: 34900, currency: 'MXN' },
    });
    for (const line of netflix.lines) {
      expect(line.amountCents).toBe(-1934);
      expect(line.origAmountCents).toBe(-34900);
      expect(line.origCurrency).toBe('MXN');
      // USD per MXN × 10⁸ = 19.34 / 349
      expect(line.rateE8).toBe(5_541_547);
    }
  });

  it('an expense must balance', () => {
    expect(() =>
      buildExpense({
        occurredOn: '2026-12-10',
        currency: 'USD',
        from: [{ subsectionId: 'rent', amountCents: 100 }],
        paidWith: [{ locationId: 'checking', amountCents: 99 }],
      }),
    ).toThrow(/does not balance/);
  });

  it('transfer moves money between locations only', () => {
    const payCard = buildTransfer({
      occurredOn: '2026-12-07',
      currency: 'USD',
      fromLocationId: 'checking',
      toLocationId: 'visa',
      amountCents: 14000,
    });
    expect(brief(payCard)).toEqual([
      ['checking', 'USD', -14000],
      ['visa', 'USD', 14000],
    ]);
    expect(() =>
      buildTransfer({
        occurredOn: '2026-12-07',
        currency: 'USD',
        fromLocationId: 'checking',
        toLocationId: 'checking',
        amountCents: 1,
      }),
    ).toThrow(LedgerError);
  });

  it('conversion moves planned and physical money, and records the actual rate', () => {
    const conversion = buildConversion({
      occurredOn: '2026-12-08',
      from: { subsectionId: 'usd-unassigned', locationId: 'checking', currency: 'USD', amountCents: 50000 },
      to: { subsectionId: 'mxn-unassigned', locationId: 'mxn-bank', currency: 'MXN', amountCents: 905000 },
    });
    expect(brief(conversion)).toEqual([
      ['usd-unassigned', 'USD', -50000],
      ['checking', 'USD', -50000],
      ['mxn-unassigned', 'MXN', 905000],
      ['mxn-bank', 'MXN', 905000],
    ]);
    expect(conversion.lines[0]?.rateE8).toBeNull();
    expect(conversion.lines[3]).toMatchObject({ origAmountCents: 50000, origCurrency: 'USD', rateE8: 1_810_000_000 });
  });

  it('loan draw in one currency moves planned money only, from several lenders', () => {
    const draw = buildLoanDraw({
      occurredOn: '2026-12-02',
      loanId: 'loan',
      lenderCurrency: 'USD',
      lenders: [
        { subsectionId: 'emergency', amountCents: 60000 },
        { subsectionId: 'vacation', amountCents: 40000 },
      ],
      borrower: { subsectionId: 'car-repair', currency: 'USD' },
    });
    expect(brief(draw)).toEqual([
      ['emergency', 'USD', -60000],
      ['vacation', 'USD', -40000],
      ['car-repair', 'USD', 100000],
    ]);
  });

  it('loan repayment in one currency must split exactly across lenders', () => {
    const repay = (lenders: { subsectionId: string; amountCents: number }[]) =>
      buildLoanRepayment({
        occurredOn: '2026-12-09',
        loanId: 'loan',
        payer: { subsectionId: 'car-repair', currency: 'USD', amountCents: 10000 },
        lenderCurrency: 'USD',
        lenders,
      });
    expect(
      brief(
        repay([
          { subsectionId: 'emergency', amountCents: 6000 },
          { subsectionId: 'vacation', amountCents: 4000 },
        ]),
      ),
    ).toEqual([
      ['car-repair', 'USD', -10000],
      ['emergency', 'USD', 6000],
      ['vacation', 'USD', 4000],
    ]);
    expect(() => repay([{ subsectionId: 'emergency', amountCents: 9999 }])).toThrow(/does not add up/);
  });

  it('a cross-currency loan needs its locations', () => {
    expect(() =>
      buildLoanDraw({
        occurredOn: '2026-12-02',
        loanId: 'loan',
        lenderCurrency: 'MXN',
        lenders: [{ subsectionId: 'mxn-emergency', amountCents: 100 }],
        borrower: { subsectionId: 'car-repair', currency: 'USD' },
      }),
    ).toThrow(/across currencies/);
  });

  it('account opening balance: money already in a location waits in Unassigned', () => {
    expect(
      brief(
        buildAccountOpeningBalance({
          occurredOn: '2026-11-29',
          pools: USD,
          locationId: 'checking',
          amountCents: 214000,
        }),
      ),
    ).toEqual([
      ['usd-unassigned', 'USD', 214000],
      ['checking', 'USD', 214000],
    ]);
    // A card that starts out owing.
    expect(
      brief(
        buildAccountOpeningBalance({ occurredOn: '2026-11-29', pools: USD, locationId: 'visa', amountCents: -4000 }),
      ),
    ).toEqual([
      ['usd-unassigned', 'USD', -4000],
      ['visa', 'USD', -4000],
    ]);
  });

  it('subsection starting balance moves money from Unassigned', () => {
    expect(
      brief(
        buildSubsectionOpeningBalance({
          occurredOn: '2026-11-29',
          pools: USD,
          subsectionId: 'emergency',
          amountCents: 150000,
        }),
      ),
    ).toEqual([
      ['usd-unassigned', 'USD', -150000],
      ['emergency', 'USD', 150000],
    ]);
  });

  it('reversal flips every line, including original amounts, and keeps the date', () => {
    const original = buildExpense({
      occurredOn: '2026-12-10',
      currency: 'USD',
      from: [{ subsectionId: 'subscriptions', amountCents: 1934 }],
      paidWith: [{ locationId: 'visa', amountCents: 1934 }],
      original: { amountCents: 34900, currency: 'MXN' },
    });
    const reversal = buildReversal({ id: 'e1', ...original });
    expect(reversal.kind).toBe('reversal');
    expect(reversal.reversesEntryId).toBe('e1');
    expect(reversal.occurredOn).toBe('2026-12-10');
    expect(reversal.lines.map((l) => [l.amountCents, l.origAmountCents, l.rateE8])).toEqual([
      [1934, 34900, 5_541_547],
      [1934, 34900, 5_541_547],
    ]);
    expect(() => buildReversal({ id: 'r1', ...reversal })).toThrow(/cannot be reversed/);
  });

  it('a cross-currency reversal is valid', () => {
    const draw = buildLoanDraw({
      occurredOn: '2026-12-02',
      loanId: 'car-loan',
      lenderCurrency: 'MXN',
      lenders: [{ subsectionId: 'mxn-emergency', amountCents: 1_000_000 }],
      borrower: { subsectionId: 'car-repair', currency: 'USD' },
      conversion: { fromLocationId: 'mxn-bank', toLocationId: 'checking', receivedCents: 57971 },
    });
    expect(() => buildReversal({ id: 'd1', ...draw })).not.toThrow();
  });
});

describe('validateEntry', () => {
  it('accepts a balanced entry', () => {
    expect(() =>
      validateEntry(base([subsectionLine('a', 'USD', -100), subsectionLine('b', 'USD', 100)])),
    ).not.toThrow();
  });

  it('throws when subsections and locations do not change by the same amount', () => {
    expect(() =>
      validateEntry(base([subsectionLine('a', 'USD', 100), locationLine('checking', 'USD', 99)], 'transfer')),
    ).toThrow(/does not balance in USD/);
    expect(() => validateEntry(base([subsectionLine('a', 'USD', -100), subsectionLine('b', 'USD', 99)]))).toThrow(
      /does not balance/,
    );
  });

  it('checks the balance per currency', () => {
    const lines = [
      subsectionLine('a', 'USD', -100),
      locationLine('x', 'USD', -100),
      subsectionLine('b', 'MXN', 1800, { origAmountCents: 100, origCurrency: 'USD', rateE8: 1_800_000_000 }),
      locationLine('y', 'MXN', 1700, { origAmountCents: 100, origCurrency: 'USD', rateE8: 1_700_000_000 }),
    ];
    expect(() => validateEntry(base(lines, 'conversion'))).toThrow(/does not balance in MXN/);
  });

  it('requires each line to be on a subsection XOR a location', () => {
    const both: LineDraft = { ...subsectionLine('a', 'USD', 100), locationId: 'x' };
    const neither: LineDraft = { ...subsectionLine('a', 'USD', 100), subsectionId: null };
    expect(() => validateEntry(base([both, subsectionLine('b', 'USD', -100)]))).toThrow(/not both or neither/);
    expect(() => validateEntry(base([neither, subsectionLine('b', 'USD', -100)]))).toThrow(/not both or neither/);
  });

  it('rejects zero, fractional and single-line entries', () => {
    expect(() => validateEntry(base([subsectionLine('a', 'USD', 0), subsectionLine('b', 'USD', 0)]))).toThrow(
      /non-zero/,
    );
    expect(() => validateEntry(base([subsectionLine('a', 'USD', 0.5), subsectionLine('b', 'USD', -0.5)]))).toThrow(
      /whole cents/,
    );
    expect(() => validateEntry(base([subsectionLine('a', 'USD', 0)]))).toThrow(/two lines/);
  });

  it('requires cross-currency lines to carry the rate', () => {
    const lines = [
      subsectionLine('a', 'USD', -100),
      locationLine('x', 'USD', -100),
      subsectionLine('b', 'MXN', 1810),
      locationLine('y', 'MXN', 1810),
    ];
    expect(() => validateEntry(base(lines, 'conversion'))).toThrow(/carry the rate/);
    const halfRated = [
      ...lines.slice(0, 3),
      locationLine('y', 'MXN', 1810, { origAmountCents: 100, origCurrency: 'USD', rateE8: 1_810_000_000 }),
    ];
    expect(() => validateEntry(base(halfRated, 'conversion'))).toThrow(/every MXN line/);
  });

  it('only lets conversions and loans cross currencies', () => {
    const orig = { origAmountCents: 100, origCurrency: 'USD', rateE8: 1_810_000_000 };
    const lines = [
      subsectionLine('a', 'USD', -100),
      locationLine('x', 'USD', -100),
      subsectionLine('b', 'MXN', 1810, orig),
      locationLine('y', 'MXN', 1810, orig),
    ];
    expect(() => validateEntry(base(lines, 'expense'))).toThrow(/only conversions and loans/);
  });

  it('enforces the shape of each kind', () => {
    expect(() =>
      validateEntry(base([subsectionLine('a', 'USD', -100), locationLine('x', 'USD', -100)], 'allocation')),
    ).toThrow(/no location lines/);
    expect(() =>
      validateEntry(base([subsectionLine('a', 'USD', 100), locationLine('x', 'USD', 100)], 'reversal')),
    ).toThrow(/reversesEntryId is required/);
    expect(() =>
      validateEntry(base([subsectionLine('a', 'USD', 100), locationLine('x', 'USD', 100)], 'adjustment')),
    ).toThrow(/reconciliationId is required/);
    expect(() =>
      validateEntry(base([subsectionLine('a', 'USD', -100), subsectionLine('b', 'USD', 100)], 'loan_draw')),
    ).toThrow(/loanId is required/);
    expect(() =>
      validateEntry({
        ...base([subsectionLine('a', 'USD', -100), subsectionLine('b', 'USD', 100)]),
        spendingCategoryId: 'gas',
      }),
    ).toThrow(/spendingCategoryId does not apply/);
  });
});

describe('buildSubsectionMove (M15)', () => {
  it('moves money between two subsections, both lines held in one account', () => {
    const move = buildSubsectionMove({
      occurredOn: '2026-12-04',
      currency: 'MXN',
      fromSubsectionId: 'predial',
      toSubsectionId: 'corrections',
      amountCents: 139500,
      heldLocationId: 'dad',
      note: 'It was the predial',
    });
    expect(move.kind).toBe('allocation');
    expect(move.lines.map((l) => [l.subsectionId, l.amountCents, l.heldLocationId])).toEqual([
      ['predial', -139500, 'dad'],
      ['corrections', 139500, 'dad'],
    ]);
    expect(move.note).toBe('It was the predial');
    expect(() => validateEntry(move)).not.toThrow();
  });

  it('leaves the lines unplaced before placement, and refuses zero or the same subsection', () => {
    const base = { occurredOn: '2026-12-04', currency: 'USD', fromSubsectionId: 'a', toSubsectionId: 'b' };
    expect(buildSubsectionMove({ ...base, amountCents: 100, heldLocationId: null }).lines[0]?.heldLocationId).toBe(
      undefined,
    );
    expect(() => buildSubsectionMove({ ...base, amountCents: 0, heldLocationId: 'x' })).toThrow('above zero');
    expect(() => buildSubsectionMove({ ...base, toSubsectionId: 'a', amountCents: 100, heldLocationId: 'x' })).toThrow(
      'cannot move money into the subsection it comes from',
    );
  });
});
