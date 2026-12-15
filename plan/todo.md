# To-do

Every open to-do for the project, in one place: manual setup steps, follow-ups and small chores. Milestones stay in [`roadmap.md`](./roadmap.md); this file is for everything that isn't a milestone.

Add new items here, not in other docs or code comments. When one is done, tick it and add the date, or delete it if there's nothing worth keeping.

## Open

### Firebase (M17)

- [ ] **Enforce App Check for Cloud Firestore** ([`firebase-setup.md`](./firebase-setup.md), step 4.3). Firebase console → **App Check → APIs → Cloud Firestore → Enforce**. Wait until the metrics show the live site's requests as verified. The live app already sends valid tokens: checked on Dec 9, 2026, the token exchange returns 200 and Firestore writes carry `x-firebase-appcheck`. Afterwards, send one report from the live site and one from `npm run dev`; both should reach Firestore.
- [ ] **Register the App Check debug token for local development** (step 4.4), before or right after enforcing. Run `npm run dev`, copy the `App Check debug token: …` line from the browser console, then **App Check → Apps → ⋮ → Manage debug tokens → Add**. Without it, `npm run dev` can't send reports once App Check is enforced.

### Triage page (M18)

- [ ] **Try the real triage page by hand** (the automated tests use a fake): open a report, set a status and a reply, save a note, then check that My reports on the sending device shows the answer.

### Sync access requests (M19)

- [ ] **Redeploy the Firestore rules** once the M19 pull request exists (`firebase deploy --only firestore:rules`). Until then the live rules refuse sync access requests and the Added status.
- [ ] **Try a request by hand:** from Settings → Sync → Request access with a Gmail that isn't a test user yet, add it in Google Cloud (Audience → Test users), click **Mark as added** on the triage page, then check Settings on the requesting device.

### v2

- [ ] **Planning rates in v2.** A bucket's weekly amount and ahead or behind count only money in the plan's currency (`getBucketProgress`); count other currencies at a planning rate once v2 has rates.
- [ ] **Decide whether outside locations need a bucket** (open question in `plan/v2/spec.md`). The schema requires one on both sides today.

### Chores

- [ ] **Steady the flaky v1 e2e test** `money-locations.spec.ts` "a database from before M8 asks once where the money is": it fails now and then in the full suite with two workers and passes alone.

- [ ] **Update the GitHub Actions that run on Node 20** (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/configure-pages@v5`). GitHub warns they're deprecated and forces them onto Node 24.
- [ ] **Remove the unused `defaultTransferParts` import** in `apps/web/src/db/repo/allocate.ts` (Biome warning).

## Done

- [x] Redeploy the rules for M18 and make yourself the admin (`admins/{UID}` in Firestore, `firebase-setup.md` step 5.5), Dec 9, 2026.
- [x] Turn on Google sign-in in Firebase Auth and add `lalona.github.io` as an authorized domain (`firebase-setup.md`, steps 5.1–5.3), Dec 9, 2026.
- [x] Re-enable GitHub Pages after the repository went private, then public again (Dec 9, 2026). Deploys had failed since PR #31.
- [x] Deploy the Firestore security rules (`firebase-setup.md`, step 6), Dec 6, 2026.
