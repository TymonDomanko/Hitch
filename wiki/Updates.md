# Updates

## For groups running their own copy
Your copy checks the original project **once a day** (around 3am UTC) and pulls in the latest **released** version, which is its `main` branch. Changes still being worked on are not released, so you only ever receive finished, tested versions. When an update is applied your site redeploys by itself and any database changes are applied automatically.

What it will and won't touch:
- Your `wrangler.toml` (your database, cron schedule) and your workflow files are **never overwritten**.
- Your data is never touched. It lives in your Cloudflare database, not in the code.
- If you changed the code yourself and an update clashes with it, nothing is changed and an **issue** is opened in your repo ("Update from the original project needs attention"). The issue explains how to fix it: press **Sync fork** if your repo has that button (copies made with the Deploy button usually don't), otherwise merge the original `main` by hand with `git remote add upstream https://github.com/TymonDomanko/hitch.git`, `git fetch upstream main`, `git merge upstream/main`, then push. Your site keeps running its current version meanwhile.

**Run it now:** repo → Actions → "Update from upstream" → Run workflow.

**Turn it off:** repo → Settings → Secrets and variables → Actions → Variables → New variable `AUTO_UPDATE` with value `false`. Turn it back on by deleting the variable or setting it to `true`.

Notes: copies made with the Deploy to Cloudflare button are redeployed by Cloudflare when the update is pushed. If you'd rather review changes first, turn automatic updates off and use Sync fork when you choose.

## For the maintainer
- `main` is the released version: the live site, the demo and everyone's copies follow it.
- Work happens on `develop`. Pull requests go into `develop`; to release, open a pull request from `develop` into `main` and merge it once CI is green. CI runs on both branches. Pushes to `main` deploy the live site and the demo; pushes to `develop` only deploy the preview.
- The update script has its own tests (`test/auto-update.test.sh`), which run in CI.

## Previewing upcoming changes
Every push to the `develop` branch also publishes a demo-mode preview at `https://hitch-preview.<your-workers-subdomain>.workers.dev` (example data, reset nightly, no email). Use it to try changes before they are released to `main`.
