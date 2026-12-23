# Simple Financial App

A manual, multi-currency personal finance planner. Your money always sits in a **location** (an account, a card, cash) and in a **bucket** (what it's for: bills, savings, this week's spending). Every paycheck, transfer, card payment and purchase is a **movement** from one location and bucket to another. You plan what's coming, cover money you'll put back later, and count your accounts now and then to keep it honest. It may be useful to someone else.

**New here? Read the [user guide](./plan/v2/user-guide.md).**

The app opens in this version (v2) by default. The previous one (v1), which splits each paycheck into subsections, is still in Settings, with its own separate data.

It's an installable web app (PWA). Your data lives in a SQLite database on your device, and you can save backups anywhere through your phone's share sheet or sync automatically to your own Google Drive. There is no server.

## Development

Requires Node 22+.

```bash
npm install
npm run dev      # http://localhost:5173
npm run check    # lint, typecheck, unit tests
npm run e2e      # browser tests (first time: cd apps/web && npx playwright install chromium)
```

- Plan and specs: [`plan/`](./plan): start with [`roadmap.md`](./plan/roadmap.md) and [`screens.md`](./plan/screens.md).
- The current version (v2): [`spec.md`](./plan/v2/spec.md) for the rules, [`data-model.md`](./plan/v2/data-model.md) for the tables and [`current-state.md`](./plan/v2/current-state.md) for what's built, screen by screen.
- The previous version (v1), screen by screen: [`current-state.md`](./plan/current-state.md).
- Working with Claude Code: [`CLAUDE.md`](./CLAUDE.md).
- Every push to `main` deploys to GitHub Pages.

### Firebase (problem reports)

Problem reports and ideas go to Firestore. The one-time console setup is in [`plan/firebase-setup.md`](./plan/firebase-setup.md). The security rules are in `firebase/firestore.rules`, and `.firebaserc` names the project under the alias `simple_financial_app`.

```bash
npm install -g firebase-tools
firebase login                           # an account with access to the Firebase project
firebase use simple_financial_app        # once per clone
firebase deploy --only firestore:rules   # after every change to firebase/firestore.rules
npm run test:rules                       # rules tests against the emulator (needs Java 21)
```

## License & Commercial Use

This project is source-available under the **FSL-1.1-Apache-2.0** (Functional Source License, Apache 2.0 future license) (see the [LICENSE](./LICENSE) file for full details).

* **Permitted:** Any use that is not a competing use: reading the code, learning, personal budgeting, modifying, self-hosting, and internal use, including inside a company.
* **Restricted:** Offering this software, or a substantially similar one, as a commercial product or service that competes with Simple Financial App.
* **Becomes Apache 2.0:** Two years after each version is released, that version is also available under the Apache License 2.0.
* For commercial licensing inquiries, contact **sebastianxiro@gmail.com**.

## Disclaimer (Not Financial Advice)

**Simple Financial App** is provided strictly for personal informational, educational, and organizational purposes. 

* **No Financial, Tax, or Legal Advice:** Nothing in this software, its calculations, projections, or documentation constitutes financial, investment, tax, accounting, or legal advice. The author is not a licensed financial advisor or certified public accountant. You are solely responsible for verifying all numbers, tax rules, and financial decisions before acting on them.
* **No Warranty & Zero Liability:** As stated in the `LICENSE`, this software is provided **"AS IS"** without warranty of any kind. Under no circumstances shall the author or contributors be liable for any financial loss, overdrafts, missed payments, inaccurate calculations, data loss, or damages resulting from the use or inability to use this software.
* **Security & Self-Hosting Responsibility:** If you self-host or run this application locally, you are solely responsible for securing your environment, database, API keys, and financial credentials.
