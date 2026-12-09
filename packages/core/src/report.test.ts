import { describe, expect, it } from 'vitest';
import { newId } from './id';
import { REPORT_LIMITS, type ReportPayload, readReportStatus, validateReport } from './report';

const valid = (patch: Partial<ReportPayload> = {}): ReportPayload => ({
  id: newId(),
  type: 'problem',
  title: 'The week total is wrong',
  body: 'After undoing a spend, Home still shows the old total.',
  contactEmail: null,
  appVersion: '0.1.0',
  dbVersion: 9,
  platform: 'Chrome 131 on Android · installed · 412 px wide · sync off',
  diagnostics: 'Diagnostic log · 0 events',
  ...patch,
});

describe('validateReport', () => {
  it('accepts a complete report, with or without an email and diagnostics', () => {
    expect(validateReport(valid())).toEqual([]);
    expect(validateReport(valid({ type: 'idea', contactEmail: 'ana@example.com', diagnostics: null }))).toEqual([]);
    expect(validateReport(valid({ dbVersion: null }))).toEqual([]);
  });

  it('needs a title and a description', () => {
    expect(validateReport(valid({ title: '  ', body: '' }))).toEqual(['title is required', 'body is required']);
  });

  it('refuses text over its limit', () => {
    expect(validateReport(valid({ title: 'x'.repeat(REPORT_LIMITS.title + 1) }))).toEqual([
      'title is longer than 120 characters',
    ]);
    expect(validateReport(valid({ body: 'x'.repeat(REPORT_LIMITS.body + 1) }))).toHaveLength(1);
    expect(validateReport(valid({ diagnostics: 'x'.repeat(REPORT_LIMITS.diagnostics + 1) }))).toHaveLength(1);
    expect(validateReport(valid({ title: 'x'.repeat(REPORT_LIMITS.title) }))).toEqual([]);
  });

  it('refuses a bad email, type, ID or database version', () => {
    expect(validateReport(valid({ contactEmail: 'not an email' }))).toEqual(['contactEmail is not an email address']);
    expect(validateReport(valid({ type: 'praise' as ReportPayload['type'] }))).toEqual(['unknown type praise']);
    expect(validateReport(valid({ id: 'abc' }))).toEqual(['id must be a UUID']);
    expect(validateReport(valid({ dbVersion: 1.5 }))).toEqual(['dbVersion must be a whole number']);
  });
});

describe('validateReport: sync access requests (M19)', () => {
  const request = (patch: Partial<ReportPayload> = {}) =>
    valid({
      type: 'sync_access',
      title: 'Sync access',
      body: '',
      contactEmail: 'ana@gmail.com',
      diagnostics: null,
      ...patch,
    });

  it('needs the Google email; the note is optional', () => {
    expect(validateReport(request())).toEqual([]);
    expect(validateReport(request({ body: 'I use two phones.' }))).toEqual([]);
    expect(validateReport(request({ contactEmail: null }))).toEqual(['a sync access request needs the Google email']);
  });

  it('carries no diagnostic info', () => {
    expect(validateReport(request({ diagnostics: 'Diagnostic log · 0 events' }))).toEqual([
      'a sync access request has no diagnostic info',
    ]);
  });

  it('other reports still need a description', () => {
    expect(validateReport(valid({ body: '' }))).toEqual(['body is required']);
  });
});

describe('readReportStatus', () => {
  it('reads a status document', () => {
    expect(
      readReportStatus({ status: 'resolved', reply: 'Fixed in 0.2', updatedAt: '2026-12-07T10:00:00.000Z' }),
    ).toEqual({ status: 'resolved', reply: 'Fixed in 0.2', updatedAt: '2026-12-07T10:00:00.000Z' });
  });

  it('reads added (M19)', () => {
    expect(readReportStatus({ status: 'added', reply: null }).status).toBe('added');
  });

  it('treats a missing or unknown status as received, and a blank reply as none', () => {
    expect(readReportStatus(null)).toEqual({ status: 'received', reply: null, updatedAt: null });
    expect(readReportStatus({ status: 'archived', reply: '  ' })).toEqual({
      status: 'received',
      reply: null,
      updatedAt: null,
    });
  });
});
