/** M17: the queue of this device's reports, against the fake sender. */
import { newId, type ReportPayload } from '@sfa/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE_REPORTS_KEY, FAKE_STATUS_KEY, FakeSender } from './fake';
import { createReportQueue, MY_REPORTS_KEY, type MyReport, mergeStatuses } from './queue';
import { FeedbackError } from './sender';

class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, value);
  removeItem = (key: string) => void this.items.delete(key);
}

let browser: MemoryStorage;
let online: boolean;
let clock: number;

beforeEach(() => {
  browser = new MemoryStorage();
  online = true;
  clock = Date.parse('2026-12-06T10:00:00Z');
  vi.stubGlobal('localStorage', browser);
  vi.stubGlobal('navigator', {
    get onLine() {
      return online;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const now = () => {
  clock += 1000;
  return new Date(clock);
};
const report = (patch: Partial<ReportPayload> = {}): ReportPayload => ({
  id: newId(),
  type: 'problem',
  title: 'Home shows the wrong total',
  body: 'After undo the week total stayed the same.',
  contactEmail: null,
  appVersion: '0.1.0',
  dbVersion: 9,
  platform: 'Chrome 131 on Android · in a browser tab · 412 px wide · sync off',
  diagnostics: 'Diagnostic log · 0 events',
  ...patch,
});
const sentToFake = () => JSON.parse(browser.getItem(FAKE_REPORTS_KEY) ?? '[]') as ReportPayload[];

function makeQueue(sender = new FakeSender()) {
  return createReportQueue(browser, async () => sender, now);
}

describe('report queue', () => {
  it('sends a report and remembers it on this device without its contents', async () => {
    const queue = makeQueue();
    const payload = report();
    expect(await queue.submit(payload)).toBe('sent');
    expect(sentToFake().map((r) => r.id)).toEqual([payload.id]);
    const [mine] = queue.list();
    expect(mine).toMatchObject({ id: payload.id, title: payload.title, payload: null, refused: false });
    expect(mine?.sentAt).not.toBeNull();
  });

  it('still sends after a start-up flush that found nothing to send', async () => {
    const queue = makeQueue();
    await queue.flush();
    expect(await queue.submit(report())).toBe('sent');
  });

  it('keeps a report that can’t be sent, and sends it on the next start', async () => {
    online = false;
    const payload = report({ type: 'idea', contactEmail: null, diagnostics: null });
    expect(await makeQueue().submit(payload)).toBe('waiting');
    expect(sentToFake()).toEqual([]);
    const { reports } = await makeQueue().view();
    expect(reports.map((r) => r.state)).toEqual(['waiting']);

    // Next start, online again: a new queue over the same storage sends it.
    online = true;
    await makeQueue().flush();
    expect(sentToFake().map((r) => r.id)).toEqual([payload.id]);
    expect((await makeQueue().view()).reports.map((r) => r.state)).toEqual(['received']);
  });

  it('sends waiting reports oldest first and stops at the first network failure', async () => {
    online = false;
    const queue = makeQueue();
    const first = report({ title: 'First' });
    const second = report({ title: 'Second' });
    await queue.submit(first);
    await queue.submit(second);
    online = true;
    await queue.flush();
    expect(sentToFake().map((r) => r.title)).toEqual(['First', 'Second']);
  });

  it('a refused report isn’t sent again; refused after a lost answer, it already landed', async () => {
    const refusing = {
      submit: vi.fn(async () => Promise.reject(new FeedbackError('rejected', 'permission-denied'))),
      getStatuses: vi.fn(),
    };
    const queue = createReportQueue(browser, async () => refusing, now);
    expect(await queue.submit(report())).toBe('waiting');
    expect(queue.list()[0]).toMatchObject({ refused: true, payload: null, sentAt: null });
    await queue.flush();
    expect(refusing.submit).toHaveBeenCalledTimes(1);

    // A network error, then "already exists" on the retry: the first try reached the server.
    const flaky = {
      submit: vi
        .fn()
        .mockRejectedValueOnce(new FeedbackError('offline', 'timeout'))
        .mockRejectedValueOnce(new FeedbackError('rejected', 'permission-denied')),
      getStatuses: vi.fn(async () => ({})),
    };
    const second = createReportQueue(new MemoryStorage(), async () => flaky, now);
    expect(await second.submit(report())).toBe('waiting');
    await second.flush();
    expect(second.list()[0]?.sentAt).not.toBeNull();
  });

  it('refuses to queue a report that can never be sent', async () => {
    await expect(makeQueue().submit(report({ title: '' }))).rejects.toThrow(/title is required/);
    expect(browser.getItem(MY_REPORTS_KEY)).toBeNull();
  });

  it('shows the developer’s status and reply', async () => {
    const queue = makeQueue();
    const fixed = report({ title: 'Fixed one' });
    const pending = report({ title: 'Still open' });
    await queue.submit(fixed);
    await queue.submit(pending);
    browser.setItem(FAKE_STATUS_KEY, JSON.stringify({ [fixed.id]: { status: 'resolved', reply: 'Fixed in 0.2.0' } }));
    const { reports, checked } = await queue.view();
    expect(checked).toBe(true);
    expect(reports.map((r) => [r.title, r.state, r.reply])).toEqual([
      ['Still open', 'received', null],
      ['Fixed one', 'resolved', 'Fixed in 0.2.0'],
    ]);

    online = false;
    const offline = await queue.view();
    expect(offline.checked).toBe(false);
    expect(offline.reports.map((r) => r.state)).toEqual(['received', 'received']);
  });
});

describe('mergeStatuses', () => {
  const mine = (patch: Partial<MyReport>): MyReport => ({
    id: newId(),
    type: 'problem',
    title: 't',
    createdAt: '2026-12-06T10:00:00.000Z',
    sentAt: '2026-12-06T10:00:01.000Z',
    payload: null,
    attempts: 0,
    refused: false,
    ...patch,
  });

  it('newest first; waiting and refused reports keep their own state and show no reply', () => {
    const waiting = mine({ createdAt: '2026-12-06T12:00:00.000Z', sentAt: null });
    const refused = mine({ createdAt: '2026-12-06T11:00:00.000Z', sentAt: null, refused: true });
    const answered = mine({});
    const view = mergeStatuses([answered, waiting, refused], {
      [answered.id]: { status: 'wont_do', reply: 'Out of scope', updatedAt: null },
      [waiting.id]: { status: 'resolved', reply: 'x', updatedAt: null },
    });
    expect(view.map((r) => [r.id, r.state, r.reply])).toEqual([
      [waiting.id, 'waiting', null],
      [refused.id, 'not_sent', null],
      [answered.id, 'wont_do', 'Out of scope'],
    ]);
  });
});

describe('sync access (M19)', () => {
  const request = () =>
    report({ type: 'sync_access', title: 'Sync access', body: '', contactEmail: 'ana@gmail.com', diagnostics: null });
  const setStatus = (id: string, status: string) =>
    browser.setItem(FAKE_STATUS_KEY, JSON.stringify({ [id]: { status, reply: null } }));

  it('is none until this device asks', async () => {
    const queue = makeQueue();
    await queue.submit(report());
    expect(await queue.syncAccess()).toBe('none');
  });

  it('is requested while waiting or unanswered, then added, and remembers it', async () => {
    online = false;
    const queue = makeQueue();
    const payload = request();
    await queue.submit(payload);
    expect(await queue.syncAccess()).toBe('requested');
    online = true;
    expect(await queue.syncAccess()).toBe('requested');
    setStatus(payload.id, 'added');
    expect(await queue.syncAccess()).toBe('added');
    // Remembered on the device: no need to ask again, even offline.
    online = false;
    expect(await makeQueue().syncAccess()).toBe('added');
  });

  it('a request turned down can be made again', async () => {
    const queue = makeQueue();
    const payload = request();
    await queue.submit(payload);
    setStatus(payload.id, 'wont_do');
    expect(await queue.syncAccess()).toBe('none');
  });
});
