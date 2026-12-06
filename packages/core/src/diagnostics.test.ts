import { describe, expect, it } from 'vitest';
import {
  appendEvent,
  browserAndOs,
  buildDiagnostics,
  type DiagnosticEvent,
  describeError,
  describePlatform,
  diagnosticEvent,
  formatEvent,
  MAX_DIAGNOSTIC_EVENTS,
  parseEvents,
  redact,
  routePattern,
  utf8ByteLength,
} from './diagnostics';

const AT = new Date('2026-12-06T14:03:12.345Z');
const ID = '01938a6e-1f14-7587-ace6-8f566356b7e0';

describe('redact', () => {
  it.each([
    ['Rent has $0.00 in Savings', 'Rent has [n] in Savings'],
    ['paid 1,250.50 from Checking', 'paid [n] from Checking'],
    ['owes MXN 24,300.00', 'owes [n]'],
    ['app 0.1.0', 'app 0.1.0'],
    ['spent 12.50 today', 'spent [n] today'],
    ['amount 120000 is too big', 'amount [n] is too big'],
    ['send to ana.lopez@example.com please', 'send to [email] please'],
    ['Unknown subsection "Emergency fund"', 'Unknown subsection "…"'],
    [`entry ${ID} not found`, 'entry :id not found'],
    [
      'GET https://www.googleapis.com/drive/v3/files?q=name%3D%27x%27 failed',
      'GET https://www.googleapis.com/drive/v3/files?… failed',
    ],
  ])('%s', (input, output) => {
    expect(redact(input)).toBe(output);
  });

  it('keeps apostrophes inside words and small numbers', () => {
    expect(redact("Your data couldn't be opened: error 404 at step 3")).toBe(
      "Your data couldn't be opened: error 404 at step 3",
    );
  });
});

describe('routePattern', () => {
  it('replaces IDs and drops the query', () => {
    expect(routePattern(`/subsections/${ID}/bills?pay=item:${ID}&from=/x`)).toBe('/subsections/:id/bills');
    expect(routePattern('/')).toBe('/');
    expect(routePattern('/settings#top')).toBe('/settings');
  });
});

describe('describeError', () => {
  it('keeps the kind, a redacted message and the first three stack lines with their positions', () => {
    const error = new TypeError('Cannot read properties of undefined (reading "Rent $40.00")');
    error.stack = [
      'TypeError: Cannot read properties of undefined',
      '    at Ot (https://lalona.github.io/personal-finances-app/assets/index-B2x.js:12:34567)',
      '    at Sx (https://lalona.github.io/personal-finances-app/assets/index-B2x.js:40:1205)',
      '    at div',
      '    at more (x.js:1:2)',
    ].join('\n');
    expect(describeError(error)).toBe(
      [
        'TypeError: Cannot read properties of undefined (reading "…")',
        '  at Ot (https://lalona.github.io/personal-finances-app/assets/index-B2x.js:12:34567)',
        '  at Sx (https://lalona.github.io/personal-finances-app/assets/index-B2x.js:40:1205)',
        '  at div',
      ].join('\n'),
    );
  });

  it('describes something thrown that isn’t an Error', () => {
    expect(describeError('boom 1,200.00')).toBe('Thrown: boom [n]');
  });
});

describe('events', () => {
  it('redacts when the event is made; routes become patterns', () => {
    expect(diagnosticEvent('error', 'paid $12.00 to bob@x.io', AT)).toEqual({
      at: '2026-12-06T14:03:12.345Z',
      kind: 'error',
      text: 'paid [n] to [email]',
    });
    expect(diagnosticEvent('route', `/accounts/${ID}?x=1`, AT).text).toBe('/accounts/:id');
  });

  it('keeps the newest 100', () => {
    let events: DiagnosticEvent[] = [];
    for (let i = 0; i < 130; i++) events = appendEvent(events, diagnosticEvent('route', `/r${i}`, AT));
    expect(events).toHaveLength(MAX_DIAGNOSTIC_EVENTS);
    expect(events[0]?.text).toBe('/r30');
    expect(events.at(-1)?.text).toBe('/r129');
  });

  it('parses stored events, dropping anything malformed', () => {
    const good = diagnosticEvent('start', 'v0.1.0', AT);
    expect(parseEvents(JSON.stringify([good, { at: 1 }, { at: 'x', kind: 'nope', text: '' }, null]))).toEqual([good]);
    expect(parseEvents('not json')).toEqual([]);
    expect(parseEvents(null)).toEqual([]);
  });

  it('formats one event per line, continuation lines indented', () => {
    expect(formatEvent(diagnosticEvent('save', '/expense ok', AT))).toBe('2026-12-06 14:03:12 save      /expense ok');
    expect(formatEvent({ at: AT.toISOString(), kind: 'error', text: 'E: x\n  at y' })).toBe(
      `2026-12-06 14:03:12 error     E: x\n${' '.repeat(30)}  at y`,
    );
  });
});

describe('buildDiagnostics', () => {
  const events = Array.from({ length: 5 }, (_, i) => diagnosticEvent('route', `/screen${i}`, AT));

  it('lists the events oldest first under a header', () => {
    expect(buildDiagnostics(events).split('\n')).toEqual([
      'Diagnostic log · 5 events',
      ...events.map((e) => formatEvent(e)),
    ]);
  });

  it('drops the oldest events first to fit the cap, and says so', () => {
    const big = Array.from({ length: 100 }, (_, i) =>
      diagnosticEvent('error', `Error ${i % 10}: ${'x'.repeat(300)}`, AT),
    );
    const text = buildDiagnostics(big);
    expect(utf8ByteLength(text)).toBeLessThanOrEqual(16_384);
    const kept = text.split('\n').length - 1;
    expect(kept).toBeLessThan(100);
    expect(text.split('\n')[0]).toBe(`Diagnostic log · ${kept} events (${100 - kept} older dropped to fit)`);
    expect(text.endsWith(formatEvent(big[99] as DiagnosticEvent))).toBe(true);
  });

  it('counts UTF-8 bytes', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('😀')).toBe(4);
  });

  it('counts bytes, not characters', () => {
    const wide = Array.from({ length: 40 }, () => diagnosticEvent('error', 'é'.repeat(200), AT));
    const text = buildDiagnostics(wide, { maxBytes: 4000 });
    expect(utf8ByteLength(text)).toBeLessThanOrEqual(4000);
    expect(text.length).toBeLessThan(4000);
  });

  it('cuts a single event that is larger than the cap', () => {
    const text = buildDiagnostics([diagnosticEvent('error', 'y'.repeat(500), AT)], { maxBytes: 200 });
    expect(utf8ByteLength(text)).toBeLessThanOrEqual(200);
  });

  it('says when there is nothing logged', () => {
    expect(buildDiagnostics([])).toBe('Diagnostic log · 0 events');
  });
});

describe('platform', () => {
  it('names the browser and OS with the major version only', () => {
    expect(
      browserAndOs(
        'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.39 Mobile Safari/537.36',
      ),
    ).toEqual({ browser: 'Chrome 131', os: 'Android' });
    expect(
      browserAndOs(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toEqual({ browser: 'Safari 18', os: 'iOS' });
    expect(browserAndOs('Mozilla/5.0 (Windows NT 10.0) Gecko/20100101 Firefox/133.0')).toEqual({
      browser: 'Firefox 133',
      os: 'Windows',
    });
  });

  it('describes it in one line', () => {
    expect(
      describePlatform({
        browser: 'Chrome 131',
        os: 'Android',
        installed: true,
        screenWidth: 412,
        syncConnected: false,
      }),
    ).toBe('Chrome 131 on Android · installed · 412 px wide · sync off');
  });
});
