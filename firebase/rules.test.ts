/**
 * The Firestore security rules (M17), against the emulator: `npm run test:rules`.
 * A valid report can be created and nothing else; a status can be read by ID and nothing else.
 */
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { newId, REPORT_LIMITS } from '@sfa/core';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-sfa',
    firestore: { rules: readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8') },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => env.clearFirestore());

const client = () => env.unauthenticatedContext().firestore();

const report = (patch: Record<string, unknown> = {}) => ({
  type: 'problem',
  title: 'Home shows the wrong total',
  body: 'After undoing a spend the week total stayed the same.',
  contactEmail: null,
  appVersion: '0.1.0',
  dbVersion: 9,
  platform: 'Chrome 131 on Android · installed · 412 px wide · sync off',
  diagnostics: 'Diagnostic log · 0 events',
  createdAt: serverTimestamp(),
  ...patch,
});

/** Writes a document as the developer would (rules off). */
async function seed(path: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), path), data);
  });
}

describe('reports', () => {
  it('a valid report is created', async () => {
    await assertSucceeds(setDoc(doc(client(), 'reports', newId()), report()));
    await assertSucceeds(
      setDoc(
        doc(client(), 'reports', newId()),
        report({ type: 'idea', contactEmail: 'ana@example.com', diagnostics: null, dbVersion: null }),
      ),
    );
  });

  it('text at its limit is accepted', async () => {
    await assertSucceeds(
      setDoc(
        doc(client(), 'reports', newId()),
        report({
          title: 'x'.repeat(REPORT_LIMITS.title),
          body: 'x'.repeat(REPORT_LIMITS.body),
          diagnostics: 'x'.repeat(REPORT_LIMITS.diagnostics),
          platform: 'x'.repeat(REPORT_LIMITS.platform),
          appVersion: 'x'.repeat(REPORT_LIMITS.appVersion),
        }),
      ),
    );
  });

  it.each([
    ['an extra field', { amount: 120000 }],
    ['a missing field', { platform: undefined }],
    ['an unknown type', { type: 'praise' }],
    ['an empty title', { title: '' }],
    ['a long title', { title: 'x'.repeat(REPORT_LIMITS.title + 1) }],
    ['a long description', { body: 'x'.repeat(REPORT_LIMITS.body + 1) }],
    ['long diagnostics', { diagnostics: 'x'.repeat(REPORT_LIMITS.diagnostics + 1) }],
    ['a long platform', { platform: 'x'.repeat(REPORT_LIMITS.platform + 1) }],
    ['a long app version', { appVersion: 'x'.repeat(REPORT_LIMITS.appVersion + 1) }],
    ['a bad email', { contactEmail: 'not an email' }],
    ['a number as the title', { title: 42 }],
    ['a fractional database version', { dbVersion: 1.5 }],
    ['a createdAt from the client', { createdAt: Timestamp.fromDate(new Date('2026-12-06T10:00:00Z')) }],
  ])('a report with %s is refused', async (_, patch) => {
    const data = report(patch);
    for (const [key, value] of Object.entries(data)) if (value === undefined) delete data[key as keyof typeof data];
    await assertFails(setDoc(doc(client(), 'reports', newId()), data));
  });

  it('a sync access request needs the Google email and carries no diagnostics (M19)', async () => {
    const request = (patch: Record<string, unknown> = {}) =>
      report({
        type: 'sync_access',
        title: 'Sync access',
        body: '',
        contactEmail: 'ana@gmail.com',
        diagnostics: null,
        ...patch,
      });
    await assertSucceeds(setDoc(doc(client(), 'reports', newId()), request()));
    await assertSucceeds(setDoc(doc(client(), 'reports', newId()), request({ body: 'I use two phones.' })));
    await assertFails(setDoc(doc(client(), 'reports', newId()), request({ contactEmail: null })));
    await assertFails(setDoc(doc(client(), 'reports', newId()), request({ diagnostics: 'Diagnostic log · 0 events' })));
    await assertFails(setDoc(doc(client(), 'reports', newId()), report({ body: '' })));
  });

  it('a report whose ID isn’t a UUID is refused', async () => {
    await assertFails(setDoc(doc(client(), 'reports', 'my-report'), report()));
  });

  it('reports can’t be read, listed, updated or deleted', async () => {
    const id = newId();
    await assertSucceeds(setDoc(doc(client(), 'reports', id), report()));
    await assertFails(getDoc(doc(client(), 'reports', id)));
    await assertFails(getDocs(collection(client(), 'reports')));
    await assertFails(updateDoc(doc(client(), 'reports', id), { title: 'Changed' }));
    await assertFails(setDoc(doc(client(), 'reports', id), report({ title: 'Again' })));
    await assertFails(deleteDoc(doc(client(), 'reports', id)));
  });
});

describe('reportStatus', () => {
  it('can be read by ID, also when there is none yet', async () => {
    const id = newId();
    await seed(`reportStatus/${id}`, { status: 'resolved', reply: 'Fixed', updatedAt: serverTimestamp() });
    await assertSucceeds(getDoc(doc(client(), 'reportStatus', id)));
    await assertSucceeds(getDoc(doc(client(), 'reportStatus', newId())));
  });

  it('can’t be listed or written by clients', async () => {
    const id = newId();
    await seed(`reportStatus/${id}`, { status: 'received', reply: null, updatedAt: serverTimestamp() });
    await assertFails(getDocs(collection(client(), 'reportStatus')));
    await assertFails(setDoc(doc(client(), 'reportStatus', newId()), { status: 'resolved', reply: null }));
    await assertFails(updateDoc(doc(client(), 'reportStatus', id), { status: 'resolved' }));
    await assertFails(deleteDoc(doc(client(), 'reportStatus', id)));
  });
});

describe('the admin (M18)', () => {
  const ADMIN = 'admin-uid';
  const admin = () => env.authenticatedContext(ADMIN).firestore();
  const stranger = () => env.authenticatedContext('someone-else').firestore();
  const status = (patch: Record<string, unknown> = {}) => ({
    status: 'resolved',
    reply: 'Fixed in 0.2',
    updatedAt: serverTimestamp(),
    ...patch,
  });
  const notes = (patch: Record<string, unknown> = {}) => ({
    text: 'Asked for a backup',
    updatedAt: serverTimestamp(),
    ...patch,
  });

  beforeEach(async () => seed(`admins/${ADMIN}`, { note: 'added in the console' }));

  it('reads and lists reports, newest first', async () => {
    const id = newId();
    await assertSucceeds(setDoc(doc(client(), 'reports', id), report()));
    await assertSucceeds(getDoc(doc(admin(), 'reports', id)));
    await assertSucceeds(getDocs(query(collection(admin(), 'reports'), orderBy('createdAt', 'desc'))));
    await assertSucceeds(getDocs(collection(admin(), 'reportStatus')));
  });

  it('sets a status with a reply, and keeps private notes', async () => {
    const id = newId();
    await assertSucceeds(setDoc(doc(admin(), 'reportStatus', id), status()));
    await assertSucceeds(setDoc(doc(admin(), 'reportStatus', id), status({ status: 'in_progress', reply: null })));
    await assertSucceeds(setDoc(doc(admin(), 'reportNotes', id), notes()));
    await assertSucceeds(getDoc(doc(admin(), 'reportNotes', id)));
    await assertSucceeds(getDoc(doc(admin(), 'admins', ADMIN)));
  });

  it('marks a sync access request as added (M19)', async () => {
    await assertSucceeds(setDoc(doc(admin(), 'reportStatus', newId()), status({ status: 'added' })));
  });

  it.each([
    ['an unknown status', status({ status: 'done' })],
    ['a long reply', status({ reply: 'x'.repeat(REPORT_LIMITS.reply + 1) })],
    ['an extra field', status({ seen: true })],
    ['a client time', status({ updatedAt: Timestamp.fromDate(new Date('2026-12-06T10:00:00Z')) })],
  ])('a status with %s is refused, even from the admin', async (_, data) => {
    await assertFails(setDoc(doc(admin(), 'reportStatus', newId()), data));
  });

  it('long notes are refused, even from the admin', async () => {
    await assertFails(
      setDoc(doc(admin(), 'reportNotes', newId()), notes({ text: 'x'.repeat(REPORT_LIMITS.notes + 1) })),
    );
  });

  it('nobody can change or delete a report, not even the admin', async () => {
    const id = newId();
    await assertSucceeds(setDoc(doc(client(), 'reports', id), report()));
    await assertFails(updateDoc(doc(admin(), 'reports', id), { title: 'Changed' }));
    await assertFails(setDoc(doc(admin(), 'reports', id), report({ title: 'Again' })));
    await assertFails(deleteDoc(doc(admin(), 'reports', id)));
    await assertFails(deleteDoc(doc(admin(), 'reportStatus', id)));
  });

  it('a signed-in user who isn’t the admin can’t read, list or write', async () => {
    const id = newId();
    await assertSucceeds(setDoc(doc(client(), 'reports', id), report()));
    await assertFails(getDoc(doc(stranger(), 'reports', id)));
    await assertFails(getDocs(collection(stranger(), 'reports')));
    await assertFails(getDocs(collection(stranger(), 'reportStatus')));
    await assertFails(setDoc(doc(stranger(), 'reportStatus', id), status()));
    await assertFails(getDoc(doc(stranger(), 'reportNotes', id)));
    await assertFails(setDoc(doc(stranger(), 'reportNotes', id), notes()));
    await assertFails(getDoc(doc(stranger(), 'admins', ADMIN)));
    await assertSucceeds(getDoc(doc(stranger(), 'admins', 'someone-else')));
  });

  it('nobody can make themselves the admin', async () => {
    await assertFails(setDoc(doc(stranger(), 'admins', 'someone-else'), { note: 'me' }));
    await assertFails(setDoc(doc(admin(), 'admins', 'someone-else'), { note: 'a friend' }));
    await assertFails(getDocs(collection(admin(), 'admins')));
  });
});
