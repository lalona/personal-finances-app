# Firebase setup

Dec 5, 2026 · @lalona

A one-time setup so the app can send problem reports and ideas to Firestore (M17), and so the developer can triage them (M18). It stays on Firebase's free Spark plan: no billing account.

**In what order** (the steps still open are tracked in [`todo.md`](./todo.md)):

1. **Before M17 is built:** steps 1, 2, 3, 4.1, 4.2 and 7.
2. **Once the M17 pull request exists** (it adds the rules): step 6, deploy the rules. Until then Firestore refuses every report.
3. **To send reports from `npm run dev`:** step 4.4, the debug token. Only needed once App Check is enforced.
4. **After M17 is merged and deployed:** step 4.3, enforce App Check, once its metrics show the live app's requests as verified.
5. **Before M18:** steps 5.1–5.4. **Once M18's pull request exists:** redeploy the rules (step 6), then step 5.5.

The values you end up with (the Firebase web config and the reCAPTCHA site key) are public: they ship inside the app. What protects the data is the security rules and App Check, not keeping these values secret.

## 1. Add Firebase to the existing project

1. Go to [console.firebase.google.com](https://console.firebase.google.com), signed in with the account that owns the **Simple Financial App** Google Cloud project (the one from [`google-drive-setup.md`](./google-drive-setup.md)). The project isn't listed there yet: a Google Cloud project shows in the Firebase console only once Firebase has been added to it.
   Click the button to create a project, but don't type a name. At the bottom of the page, click **Add Firebase to Google Cloud project** (sometimes "Already have a Google Cloud project?") and pick **Simple Financial App**. This can't be undone, and it doesn't affect the Drive sign-in in the same project.
2. Turn **Google Analytics** off. The app doesn't use it.
3. Leave the plan on **Spark** (no cost).

## 2. Register the web app

**Project overview → Add app → Web (`</>`)**. Nickname `Simple Financial App (web)`. Don't set up Firebase Hosting (the app stays on GitHub Pages). Copy these values from the config it shows: `apiKey`, `authDomain`, `projectId`, `appId`.

## 3. Create the Firestore database

**Build → Firestore Database → Create database**, in **production mode** (everything denied until the app's rules are deployed). Pick a location close to you (for example `nam5`). The location can't be changed later.

## 4. Turn on App Check (reCAPTCHA Enterprise)

App Check lets Firestore accept requests only from the real app.

1. Open [console.cloud.google.com/security/recaptcha](https://console.cloud.google.com/security/recaptcha) with the Simple Financial App project selected (Google may call this page **Fraud Defense**). Not **Security Command Center**: that one needs an organization and isn't used here. Enable the reCAPTCHA Enterprise API if asked, then **Create key**: type **Website**, score-based (no checkbox challenge). Domain: `lalona.github.io` only (Google advises against `localhost` on a production key; local development uses the debug token in 4.4). Copy the **site key** (the key's ID).
2. In the Firebase console, sidebar **Security → App Check** (or **All products → App Check**; click **Get started** the first time) → **Apps** tab: click the web app, choose **reCAPTCHA Enterprise**, paste the site key, keep the defaults (1 hour token, 0.5 threshold) and **Save**. If the Apps tab is empty, do step 2 first.
3. **Don't enforce yet.** Once M17 is deployed and the App Check metrics show your requests as verified, open **App Check → APIs → Cloud Firestore → Enforce**.
4. For local development, M17 uses App Check's debug provider: the first run prints a debug token in the browser console. Add it under **App Check → Apps → ⋮ → Manage debug tokens**.

## 5. Google sign-in for the triage page (before M18)

1. In the Firebase console, open the project. In the sidebar, expand **Security** (the group App Check is in) and click **Authentication** (or **All products → Authentication**).
2. Click **Get started** (first time only) → **Sign-in method** tab → **Add new provider** → **Google**. Turn on **Enable**, pick your Gmail as **Support email for project**, keep the public-facing name, and click **Save**.
   Firebase creates its own OAuth client ("Web client (auto created by Google Service)" under APIs & Services → Credentials). Leave it; it doesn't change the client the app uses for Drive sync.
3. **Settings** tab → **Authorized domains** → **Add domain** → `lalona.github.io` → **Add**. `localhost` and the project's `firebaseapp.com` domain are there already.
4. The Google app stays in Testing (sync is invite-only), so the account you'll sign in to `/admin` with must be a test user: Google Auth Platform → **Audience → Test users**. You probably added yourself for sync already.
5. **Make yourself the admin** (after M18's rules are deployed, step 6):
   1. Open the triage page and sign in with Google: `http://localhost:5173/#/admin` from `npm run dev`, or `https://lalona.github.io/personal-finances-app/#/admin` once M18 is live. It says "Not allowed"; that's expected.
   2. Copy your **User UID** from **Authentication → Users**.
   3. **Firestore Database → Data → Start collection**: collection ID `admins`, document ID your UID, one field (for example `note` = `me`). Its fields aren't read; it only has to exist.
   4. Reload the triage page: the reports appear. To add another admin later, add another document; nothing needs redeploying.

## 6. Deploy the security rules

After M17 adds `firebase.json` and `firebase/firestore.rules`:

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # pick the Simple Financial App project
firebase deploy --only firestore:rules
```

Redeploy whenever `firestore.rules` changes.

## 7. Give the values to the app

- **On your machine,** in `apps/web/.env.local`:

  ```
  VITE_FIREBASE_API_KEY=...
  VITE_FIREBASE_AUTH_DOMAIN=...
  VITE_FIREBASE_PROJECT_ID=...
  VITE_FIREBASE_APP_ID=...
  VITE_RECAPTCHA_SITE_KEY=...
  ```

- **For the live site:** GitHub → **Settings → Secrets and variables → Actions → Variables**: `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID`, `RECAPTCHA_SITE_KEY`. M17 passes them to the build in `deploy.yml`.
- **Restrict the API key:** Google Cloud console → **APIs & Services → Credentials** → the browser key Firebase created → **Website restrictions**: `https://lalona.github.io/*`, `http://localhost:5173/*`, `http://localhost:4173/*`.

## Triage without the admin page

The triage page (`/#/admin`, M18) does this for you. Without it, reports can be read in **Firestore Database → Data → `reports`**. To answer one, add a document with the same ID in `reportStatus` with `status` (`received`, `in_progress`, `resolved`, `wont_do`), `reply` and `updatedAt`.
