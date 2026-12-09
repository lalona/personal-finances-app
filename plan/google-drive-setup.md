# Google Drive setup

Dec 2, 2026 · @lalona

A one-time setup so the app can sign in with Google and keep its database file in the user's Google Drive. It's free and takes about 15 minutes. Do it before milestone 6.

You end up with one value, the **OAuth client ID**. It is public (it ships inside the app), so it isn't a secret. There is no client secret: the app runs in the browser and couldn't keep one safe.

## 1. Create a project

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with your Google account.
2. Project picker (top bar) → **New project**. Name: `Simple Financial App`. No organization is needed. **Create**, then make sure it's the selected project.

No billing account is needed.

## 2. Turn on the Drive API

**APIs & Services → Library**, search for **Google Drive API**, open it and click **Enable**.

## 3. Configure Google Auth (the consent screen)

Open **Google Auth Platform** (search for it in the top bar). If it asks you to get started, fill in:

- **App information:** app name `Simple Financial App`, user support email: your email.
- **Audience:** **External** (anyone with a Google account).
- **Contact information:** your email.
- Agree to the policy and **Create**.

Then, in the left menu:

- **Branding:** optionally add the home page `https://lalona.github.io/personal-finances-app/`. Skip the logo for now: a logo triggers a brand review.
- **Data access → Add or remove scopes:** filter for `drive.file` and tick **`.../auth/drive.file`** ("See, edit, create, and delete only the specific Google Drive files you use with this app"). **Update**, then **Save**. Don't add any other Drive scope: `drive.file` is non-sensitive, so the app needs no security review; wider Drive scopes do.
- **Audience → Test users:** add your own Gmail address (and anyone else who will try it early).

While the app is in **Testing**, only the test users can sign in. When you want anyone to be able to use sync, go to **Audience → Publish app**. With only non-sensitive scopes, Google asks at most for a basic check of the app's name and home page.

### Invite someone (sync access requests, M19)

Sync stays invite-only while the app is in Testing. People ask from the app (**Settings → Sync → Request access**); the request lands on the triage page (`/#/admin`) as a **Sync access** report with their Google email.

1. Google Cloud console → **Google Auth Platform → Audience → Test users → Add users**, paste the email from the request, **Save**.
2. On the triage page, open the request and click **Mark as added**. It sets the status to Added with the reply "You've been added. Open Settings → Connect Google Drive." (or the reply you wrote). The person's Settings then says "You've been added" above Connect.

Google allows **up to 100 test users** while the app is in Testing. Past that, the app has to be published (see above). Google offers no way for the app to read the test-user list, which is why this step is by hand.

## 4. Create the OAuth client

**Google Auth Platform → Clients → Create client**:

- Application type: **Web application**
- Name: `Simple Financial App (web)`
- **Authorized JavaScript origins** (origin only: no path, no trailing slash):
  - `http://localhost:5173` (development)
  - `http://localhost:4173` (tests)
  - `https://lalona.github.io` (live app)
- **Authorized redirect URIs:** leave empty. The app uses Google's pop-up sign-in, which doesn't redirect.

**Create**, then copy the **Client ID** (it ends in `.apps.googleusercontent.com`). Changes can take a few minutes to start working.

## 5. Give the client ID to the app

- **On your machine:** create `apps/web/.env.local` with:

  ```
  VITE_GOOGLE_CLIENT_ID=1234567890-abc...apps.googleusercontent.com
  ```

  Git ignores this file.
- **For the live site:** GitHub → repository **Settings → Secrets and variables → Actions → Variables → New repository variable**. Name `GOOGLE_CLIENT_ID`, value: the client ID. The deploy workflow already passes it to the build.

## What users see

- The first time they tap **Sign in with Google**, Google shows the app name and one permission: access only to the files this app creates.
- The database appears in their Drive as **My Drive → Simple Financial App → finances.sqlite**. They can see it, download it or delete it like any other file.
- They can remove the app's access at any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

## If something goes wrong

| Message | Fix |
| --- | --- |
| `origin_mismatch` | The page's origin isn't in **Authorized JavaScript origins**. Check the port and that there's no path or trailing slash. |
| "Access blocked: app has not completed the Google verification process" | The account isn't a test user while the app is in Testing. Add it under **Audience → Test users**, or publish the app. |
| `403` "Google Drive API has not been used in project…" | Step 2: enable the Google Drive API for this project. |
