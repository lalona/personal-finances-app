import { describe, expect, it } from 'vitest';
import { advanceDueDate, cardTopUp, proposeAllocation } from './allocate';

// The mockups' weekly paycheck: Rent … Summer vacation, then a loan repayment.
const plans = [
  { id: 'rent', plannedCents: 40000 },
  { id: 'electricity', plannedCents: 3750 },
  { id: 'health', plannedCents: 8000 },
  { id: 'laptop', plannedCents: 875 },
  { id: 'allowance', plannedCents: 7500 },
  { id: 'emergency', plannedCents: 6250 },
  { id: 'vacation', plannedCents: 9215 },
  { id: 'loan', plannedCents: 5000 },
];

describe('proposeAllocation', () => {
  it('proposes every plan when the paycheck covers the minimum; the extra stays as spending money', () => {
    const p = proposeAllocation({ receivedCents: 125000, minExpectedCents: 120000, keepFirstCents: 0, plans });
    expect(p.budgetCents).toBe(120000);
    expect(p.lines.map((l) => l.amountCents)).toEqual(plans.map((x) => x.plannedCents));
    expect(p.allocatedCents).toBe(80590);
    expect(p.spendingCents).toBe(125000 - 80590);
    expect(p.lines.every((l) => l.shortCents === 0)).toBe(true);
  });

  it('a light paycheck funds in priority order until it runs out, after keep-for-spending-first', () => {
    const p = proposeAllocation({ receivedCents: 80000, minExpectedCents: 120000, keepFirstCents: 10000, plans });
    expect(p.budgetCents).toBe(70000);
    const by = Object.fromEntries(p.lines.map((l) => [l.id, l]));
    expect(by.emergency?.amountCents).toBe(6250);
    expect(by.vacation?.amountCents).toBe(3625);
    expect(by.vacation?.shortCents).toBe(5590);
    expect(by.loan?.amountCents).toBe(0);
    expect(by.loan?.shortCents).toBe(5000);
    expect(p.allocatedCents).toBe(70000);
    expect(p.spendingCents).toBe(10000);
  });

  it('plans above the minimum are cut at the minimum', () => {
    const p = proposeAllocation({
      receivedCents: 50000,
      minExpectedCents: 50000,
      keepFirstCents: 0,
      plans: [{ id: 'a', plannedCents: 60000 }],
    });
    expect(p.lines[0]).toMatchObject({ amountCents: 50000, shortCents: 10000 });
  });

  it('keep-for-spending-first can take everything, but not more than was received', () => {
    const p = proposeAllocation({ receivedCents: 30000, minExpectedCents: 120000, keepFirstCents: 50000, plans });
    expect(p.keepFirstCents).toBe(30000);
    expect(p.allocatedCents).toBe(0);
    expect(p.spendingCents).toBe(30000);
  });
});

describe('advanceDueDate', () => {
  it('moves a due date forward by one cadence', () => {
    expect(advanceDueDate('2026-12-02', 'monthly')).toBe('2027-01-02');
    expect(advanceDueDate('2026-12-02', 'weekly')).toBe('2026-12-09');
    expect(advanceDueDate('2026-12-02', 'biweekly')).toBe('2026-12-16');
    expect(advanceDueDate('2027-03-03', 'yearly')).toBe('2028-03-03');
  });

  it('keeps the day of the month after a short month', () => {
    expect(advanceDueDate('2027-01-31', 'monthly')).toBe('2027-02-28');
  });
});

describe('cardTopUp', () => {
  it('tops the card back up to its prepay', () => {
    expect(cardTopUp(10000, 1230)).toBe(8770); // $12.30 prepay left → pay $87.70
    expect(cardTopUp(10000, -4000)).toBe(14000); // $40 borrowed → pay $140
    expect(cardTopUp(10000, 10000)).toBe(0);
    expect(cardTopUp(10000, 15000)).toBe(0);
  });

  it('with no prepay set, clears what is owed', () => {
    expect(cardTopUp(null, -8540)).toBe(8540);
    expect(cardTopUp(null, 500)).toBe(0);
  });
});
