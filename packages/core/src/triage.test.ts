import { describe, expect, it } from 'vitest';
import { REPORT_LIMITS } from './report';
import { filterTriage, replyMailto, type TriageReport, validateNotes, validateStatusUpdate } from './triage';

const row = (patch: Partial<TriageReport> = {}): TriageReport => ({
  id: '01a24a62-0a17-7358-bb0a-1e74b82640b6',
  type: 'problem',
  title: 'Home shows the wrong total',
  createdAt: '2026-12-06T10:00:00.000Z',
  hasEmail: false,
  status: 'received',
  ...patch,
});

describe('filterTriage', () => {
  const reports = [
    row({ id: 'a', title: 'Old problem', createdAt: '2026-12-01T10:00:00.000Z' }),
    row({ id: 'b', type: 'idea', title: 'Dark mode', createdAt: '2026-12-05T10:00:00.000Z', status: 'in_progress' }),
    row({ id: 'c', title: 'Sync is stuck', createdAt: '2026-12-06T10:00:00.000Z', status: 'resolved' }),
    row({ id: 'd', title: 'No date yet', createdAt: null }),
  ];
  const ids = (list: TriageReport[]) => list.map((r) => r.id);

  it('lists newest first, with reports still missing a time last', () => {
    expect(ids(filterTriage(reports, {}))).toEqual(['c', 'b', 'a', 'd']);
  });

  it('filters by type and by status', () => {
    expect(ids(filterTriage(reports, { type: 'idea' }))).toEqual(['b']);
    expect(ids(filterTriage(reports, { status: 'received' }))).toEqual(['a', 'd']);
    expect(ids(filterTriage(reports, { type: 'problem', status: 'resolved' }))).toEqual(['c']);
  });

  it('searches titles, ignoring case and spaces around the words', () => {
    expect(ids(filterTriage(reports, { search: '  SYNC ' }))).toEqual(['c']);
    expect(ids(filterTriage(reports, { search: 'problem' }))).toEqual(['a']);
    expect(ids(filterTriage(reports, { search: '' }))).toHaveLength(4);
  });
});

describe('validateStatusUpdate', () => {
  it('accepts a known status with or without a reply', () => {
    expect(validateStatusUpdate({ status: 'resolved', reply: 'Fixed in 0.2' })).toEqual([]);
    expect(validateStatusUpdate({ status: 'wont_do', reply: null })).toEqual([]);
  });

  it('refuses an unknown status and a reply over the limit', () => {
    expect(validateStatusUpdate({ status: 'done' as never, reply: null })).toEqual(['unknown status done']);
    expect(validateStatusUpdate({ status: 'resolved', reply: 'x'.repeat(REPORT_LIMITS.reply + 1) })).toEqual([
      `reply is longer than ${REPORT_LIMITS.reply} characters`,
    ]);
  });
});

describe('validateNotes', () => {
  it('limits the admin notes', () => {
    expect(validateNotes('Asked for a backup')).toEqual([]);
    expect(validateNotes('x'.repeat(REPORT_LIMITS.notes + 1))).toEqual([
      `notes are longer than ${REPORT_LIMITS.notes} characters`,
    ]);
  });
});

describe('replyMailto', () => {
  it('opens a reply with "Re: title", encoded', () => {
    expect(replyMailto('ana@example.com', 'Rent & bills: wrong?')).toBe(
      'mailto:ana@example.com?subject=Re%3A%20Rent%20%26%20bills%3A%20wrong%3F',
    );
  });
});
