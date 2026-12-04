/**
 * Milestone 9: card payments say what they're for. A card's status comes from spending money's
 * share on it, so debt from before never shows as borrowed from next week; the week-close
 * top-up refills spending money's prepay only.
 */
import { cardPaymentSplit } from '@sfa/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTestDb } from '../test-db';
import {
  assignUnassigned,
  closeSpendingPeriod,
  createHousehold,
  createLocation,
  getAccounts,
  getCardDebts,
  getCardTopUps,
  getCurrencyPools,
  getShareRows,
  getSubsectionBalances,
  logSpend,
  transferMoney,
  undoEntry,
} from './index';

vi.mock('@/db/client', async () => ({ db: (await import('../test-db')).testDb }));

let checking: string;
let card: string;
let remainder: string;
let unassigned: string;

beforeEach(async () => {
  await resetTestDb();
  await createHousehold({
    name: 'Our household',
    homeCurrency: 'USD',
    incomeSources: [
      {
        name: 'Weekly paycheck',
        currency: 'USD',
        cadence: 'weekly',
        anchorDate: '2026-11-30',
        minExpectedCents: 120000,
        isSpendingPeriodSource: true,
      },
    ],
  });
  checking = await createLocation({ name: 'FCB Main', currency: 'USD', kind: 'bank', openingBalanceCents: 200000 });
  // A card that already owed $415.53: the debt comes out of Unassigned, not spending money.
  card = await createLocation({
    name: 'BOF Credit',
    currency: 'USD',
    kind: 'credit_card',
    openingBalanceCents: -41553,
    prepayCents: 10000,
    selfCapCents: 30000,
    payoffWeeks: 3,
  });
  const pools = await getCurrencyPools('USD');
  remainder = pools?.remainderId as string;
  unassigned = pools?.unassignedId as string;
});

const cardOf = async () => (await getAccounts()).find((a) => a.id === card)?.card;
const share = async (sub: string, loc: string) =>
  (await getShareRows({ subsectionId: sub })).find((s) => s.locationId === loc)?.cents ?? 0;

describe('card status from spending money’s share', () => {
  it('debt from before is not borrowed from next week', async () => {
    expect(await cardOf()).toMatchObject({
      owedCents: 41553,
      borrowedCents: 0,
      prepaidCents: 0,
      debtBeforeCents: 41553,
      debtsBefore: [{ subsectionId: unassigned, name: 'Unassigned', owedCents: 41553 }],
      topUpCents: 10000,
    });
  });

  it('$100 prepay + $159 toward the debt (the example that started M9)', async () => {
    const parts = cardPaymentSplit({
      amountCents: 25900,
      prepayCents: 10000,
      debts: await getCardDebts(card),
      remainderId: remainder,
    });
    expect(parts).toEqual([
      { subsectionId: remainder, amountCents: 10000 },
      { subsectionId: unassigned, amountCents: 15900 },
    ]);
    await transferMoney({
      fromLocationId: checking,
      toLocationId: card,
      amountCents: 25900,
      occurredOn: '2026-12-03',
      parts,
    });
    expect(await cardOf()).toMatchObject({
      owedCents: 15653,
      prepaidCents: 10000,
      borrowedCents: 0,
      debtBeforeCents: 25653,
      capUsedPercent: 0,
      topUpCents: 0,
    });
    expect(await share(remainder, card)).toBe(10000);
    expect(await share(unassigned, card)).toBe(-25653);
  });

  it('spending past the prepay is what gets borrowed, and the cap measures only that', async () => {
    await transferMoney({
      fromLocationId: checking,
      toLocationId: card,
      amountCents: 10000,
      occurredOn: '2026-12-03',
      parts: [{ subsectionId: remainder, amountCents: 10000 }],
    });
    await logSpend({ locationId: card, amountCents: 16000, occurredOn: '2026-12-04' });
    expect(await cardOf()).toMatchObject({
      prepaidCents: 0,
      borrowedCents: 6000,
      debtBeforeCents: 41553,
      capUsedPercent: 20,
      topUpCents: 16000,
    });
  });
});

describe('week-close top-up', () => {
  it('suggests refilling spending money’s prepay and pays it as spending money’s money', async () => {
    expect((await getCardTopUps('USD')).find((c) => c.location.id === card)?.suggestedCents).toBe(10000);
    await closeSpendingPeriod({
      currency: 'USD',
      cardPayment: { fromLocationId: checking, toLocationId: card, amountCents: 10000 },
    });
    expect(await share(remainder, card)).toBe(10000);
    // The debt from before is untouched: still Unassigned's.
    expect(await share(unassigned, card)).toBe(-41553);
    expect(await cardOf()).toMatchObject({ prepaidCents: 10000, borrowedCents: 0, topUpCents: 0 });
  });
});

describe('paying card debt with this week’s spending money (M11)', () => {
  const total = async (sub: string) =>
    (await getSubsectionBalances()).find((s) => s.subsectionId === sub)?.balanceCents ?? 0;

  beforeEach(async () => {
    // This week's spending money: $310 in FCB Main.
    await assignUnassigned({ currency: 'USD', toSpendingCents: 31000, occurredOn: '2026-12-03' });
  });

  it('$100 prepay + $159 of the old debt, paid with spending money', async () => {
    const unassignedBefore = await total(unassigned);
    const parts = cardPaymentSplit({
      amountCents: 25900,
      prepayCents: 10000,
      debts: await getCardDebts(card),
      remainderId: remainder,
    });
    const id = await transferMoney({
      fromLocationId: checking,
      toLocationId: card,
      amountCents: 25900,
      occurredOn: '2026-12-04',
      parts,
      debtPaidWithSpending: true,
    });
    // Spending money paid the $159: it's down to $151, $51 in FCB Main and the $100 prepay.
    expect(await total(remainder)).toBe(15100);
    expect(await share(remainder, checking)).toBe(5100);
    expect(await share(remainder, card)).toBe(10000);
    // The debt it paid no longer needs Unassigned's money: Unassigned goes up by $159.
    expect(await total(unassigned)).toBe(unassignedBefore + 15900);
    expect(await share(unassigned, card)).toBe(-25653);
    expect(await cardOf()).toMatchObject({ prepaidCents: 10000, borrowedCents: 0, debtBeforeCents: 25653 });

    // Undoing the payment undoes the hand-over too.
    await undoEntry(id);
    expect(await total(remainder)).toBe(31000);
    expect(await total(unassigned)).toBe(unassignedBefore);
    expect(await share(unassigned, card)).toBe(-41553);
  });

  it('can’t pay more than is owed on the card', async () => {
    await expect(
      transferMoney({
        fromLocationId: checking,
        toLocationId: card,
        amountCents: 50000,
        occurredOn: '2026-12-04',
        parts: [{ subsectionId: unassigned, amountCents: 50000 }],
        debtPaidWithSpending: true,
      }),
    ).rejects.toThrow(/only pay what is owed/);
  });

  it('without it, the debt is paid with the money set aside for it (as before)', async () => {
    const unassignedBefore = await total(unassigned);
    await transferMoney({
      fromLocationId: checking,
      toLocationId: card,
      amountCents: 15900,
      occurredOn: '2026-12-04',
      parts: [{ subsectionId: unassigned, amountCents: 15900 }],
    });
    expect(await total(remainder)).toBe(31000);
    expect(await total(unassigned)).toBe(unassignedBefore);
  });
});
