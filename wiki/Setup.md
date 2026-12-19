# Setup

## How this group's copy is set up
- The code lives in the private GitHub repo `TymonDomanko/hitch` (default branch `main`).
- It is hosted on Cloudflare: a Worker (`src/worker.js`) serves the API and the static site in `public/`, and a D1 database (binding `DB`) holds all data.
- GitHub Actions ("Test & deploy", `.github/workflows/deploy.yml`) runs the tests on every push and pull request. On every push to `main` it then runs `npm run deploy`, which publishes the Worker (`wrangler deploy`, creating the D1 database on the first run) and then applies any new database migrations (`wrangler d1 migrations apply DB --remote`).
- The deploy step needs two GitHub repository secrets, `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers", plus **D1: Edit**) and `CLOUDFLARE_ACCOUNT_ID`. If the token is missing the deploy step is skipped rather than failing.
- Changes are made on a branch, opened as a pull request, and merged to `main`; the merge is what releases it. After a merge, check the **deploy** job succeeded in the Actions tab.
- A daily cron (`0 20 * * *` = 6am AEST / 7am AEDT, set in `wrangler.toml`) sends the email summary and overdue reminders.

## Deploying from scratch (about 10 minutes)
You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and Node.js 20+.

```bash
git clone https://github.com/<you>/hitch && cd hitch
npm install
npx wrangler login
npm run deploy      # publishes the site, creates your database on first run, applies the schema
```
Wrangler prints the address, e.g. `https://hitch.<subdomain>.workers.dev`.

## First login
**The first person to open the site creates the group and becomes admin**, so do this yourself straight after deploying. An email address is required. Then add people from **Settings → Team**:
- **Invite link** (single use, 7 days): the person picks their own name, email and password.
- **Shared link** (leaders or viewers only): one link for many people, with an expiry (1–30 days) and a maximum number of sign-ups (2–200). Revoke it any time.
- Admins can change roles, reset passwords, set emails and remove people.

## Auto-deploy from GitHub
In the repo, **Settings → Secrets and variables → Actions**, add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Create the token at Cloudflare → My Profile → API Tokens, using the "Edit Cloudflare Workers" template and adding **Account → D1 → Edit**.

## Custom domain
See [Custom domain](Custom-domain) for the step-by-step guide.

## Running locally
```bash
npm install
npm run dev            # http://localhost:8787 with a local database
npm test               # logic tests
node test/api.e2e.js   # API tests, against a freshly reset `npm run dev`
```
To reset the local database delete `.wrangler/` and re-run the migrations.

## Backups and limits
- **Settings → Export** gives a JSON backup (and items CSV). Take one now and then. Restore from the same screen.
- All inventory is one JSON document (limit about 1.8 MB, years of use for a typical group; returned or cancelled bookings older than 2 years, and activity beyond the newest 500 entries, move to an archive you can search on the Bookings page).
- Reading and writing both need a connection; there is no offline mode.
- Passwords are PBKDF2-hashed, sessions are 30-day HttpOnly cookies, and repeated wrong passwords lock an account for 15 minutes.
- It installs on phones as an app (PWA). The service worker version in `public/sw.js` is bumped with each change so phones pick up updates.
